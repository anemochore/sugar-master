
"""Chromium integration checks. Install websocket-client to run."""
import argparse
from contextlib import closing
from functools import partial
import http.server
import json
from pathlib import Path
import subprocess
import tempfile
import wave
import threading
import urllib.request
from urllib.parse import unquote

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from browser_smoke import wait_until
import websocket


class StaticHost(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        if path.startswith("/sugar-master/"):
            path = path[len("/sugar-master"):]
        return super().translate_path(path)

    def log_message(self, *args):
        pass


class DevTools:
    def __init__(self, connection):
        self.connection = connection
        self.index = 0
        self.errors = []

    def call(self, method, **parameters):
        self.index += 1
        self.connection.send(json.dumps({"id": self.index, "method": method, "params": parameters}))
        while True:
            response = json.loads(self.connection.recv())
            if response.get("id") == self.index:
                if "error" in response:
                    raise RuntimeError(response["error"])
                return response["result"]
            if response.get("method") == "Runtime.exceptionThrown":
                self.errors.append(response["params"]["exceptionDetails"].get("exception", response["params"]))

    def js(self, expression, evaluate_promise=False):
        result = self.call("Runtime.evaluate", expression=expression, returnByValue=True,
                           awaitPromise=evaluate_promise, userGesture=True)
        if "exceptionDetails" in result:
            raise AssertionError(result["exceptionDetails"])
        return result.get("result", {}).get("value")

    def wait(self, condition, description):
        print("Checking", description, flush=True)
        def check():
            if self.errors:
                raise AssertionError(self.errors)
            return self.js(condition)

        try:
            return wait_until(check)
        except TimeoutError as error:
            detail = self.js("[document.title,document.querySelector('#task-status')?.textContent,document.querySelector('#error')?.textContent,document.querySelector('#mini-mode')?.textContent,document.querySelector('#global-options')?.textContent]")
            raise AssertionError(f"{description}: {detail}") from error

    def click(self, id_):
        self.js(f"$id({json.dumps(id_)}).click()")

    def change(self, selector, value):
        self.js(f"field({json.dumps(selector)}, {json.dumps(value)})")

    def file(self, path):
        doc = self.call("DOM.getDocument")["root"]["nodeId"]
        input_ = self.call("DOM.querySelector", nodeId=doc, selector="#file-input")["nodeId"]
        self.call("DOM.setFileInputFiles", nodeId=input_, files=[str(path.resolve())])


def run(client, samples, downloads, dev, quick):
    client.wait("document.querySelectorAll('.pair').length>=8", "initial workspace")
    client.js("""globalThis.$id=id=>document.getElementById(id);
    globalThis.field=(sel,value)=>{const el=document.querySelector(sel);el.value=value;
      el.dispatchEvent(new Event('change',{bubbles:true}));};
    $id('file-input').addEventListener('change',e=>globalThis.testFile=e.target.files[0],true);
    true""")
    client.call("Page.setDownloadBehavior", behavior="allow", downloadPath=str(downloads))
    if dev:
        assert client.js("""[...document.querySelectorAll('[data-i18n], [data-i18n-prepend], [data-i18n-aria]')].every(node =>
            (!node.dataset.i18n || !!node.textContent.trim()) &&
            (!node.dataset.i18nPrepend || !!node.firstChild.textContent.trim()) &&
            (!node.dataset.i18nAria || !!node.getAttribute('aria-label')))""")
        judgments = client.js("""(async()=>{
          const {assessFeasibility}=await import('/src/diagnostics/findings.js');
          const {assessment}=await import('/src/ui/views.js');
          const cases=[[],[{type:'impulse',severity:'minor',repairability:'repairable',confidence:'high'}],
            [{severity:'moderate',repairability:'partial',confidence:'measured'}],
            [{severity:'severe',repairability:'notRepairable',confidence:'measured'}]];
          return cases.map(list=>{
            const findings=list.map((value,i)=>({...value,id:'test-'+i,message:'판정 테스트',range:null}));
            const before={info:{durationSec:1},findings};
            const source='suno_original';
            assessment({assessment:assessFeasibility(before,{sourceType:source}),before,source});
            if ($id('assessment-reasons').textContent.includes('Suno에서 리마스터') !==
                (findings[0]?.type==='impulse')) throw Error('Unexpected remaster advice');
            return [$id('assessment').dataset.status,$id('assessment-title').textContent];
          });
        })()""", True)
        assert judgments == [
            ["good", "종합 판정: 양호"], ["mastering_recommended", "종합 판정: 마스터링 권장"],
            ["limited_improvement", "종합 판정: 제한적 개선 가능"], ["source_revision_recommended", "종합 판정: 원본 수정 권장"],
        ]
        # Fail the first worker like a module load error, then retry without a reload.
        client.js("""{
          const OriginalWorker = window.Worker;
          window.Worker = class extends EventTarget {
            constructor() { super(); window.Worker = OriginalWorker; }
            postMessage() { queueMicrotask(() => this.dispatchEvent(new ErrorEvent('error'))); }
            terminate() {}
          };
        }""")
        client.file(samples / "Meereslied.wav")
        client.wait("$id('error').textContent.includes('Worker') && !$id('choose-file').disabled", "failed worker")
        client.js("""{
          const data=new DataTransfer();
          data.items.add(new File(['not a WAV'],'invalid.wav',{type:'audio/wav'}));
          $id('drop-zone').dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}));
        }""")
        client.wait("!$id('error').hidden && !$id('error').textContent.includes('Worker') && $id('retry-analysis').hidden", "invalid dropped WAV")
    client.file(samples / "Meereslied.wav")
    client.wait("!$id('source-type').disabled && /Meereslied/.test($id('file-name').textContent)", "WAV load")
    assert client.js("$id('source-type').value==='' && $id('retry-analysis').hidden")
    assert client.js("!$id('analyze') && !$id('cancel').hidden && $id('plan-section').hidden")
    client.click("cancel")
    client.wait("$id('task-status').textContent==='작업 취소' && !$id('retry-analysis').hidden", "analysis cancellation")
    client.click("retry-analysis")
    client.wait("$id('task-status').textContent.startsWith('음원 분석 완료')", "analysis without source")
    assert client.js("""!$id('source-hint').hidden && $id('source-type').value==='' &&
        $id('assessment').dataset.status==='source_revision_recommended' &&
        $id('assessment-reasons').textContent.includes('17.89 dB') &&
        $id('analysis-rows').textContent.includes('3:56.696') &&
        $id('row-group-microburst').textContent.includes('검토 후보 0개') &&
        !$id('analysis-rows').querySelector('[data-key$=":on"],[data-key=goal]') &&
        !$id('settings-prompt').hidden && $id('master').disabled && $id('reset').disabled""")
    client.js("""window.workerCalls=[];
      const post=Worker.prototype.postMessage;
      Worker.prototype.postMessage=function(message,...args){
        workerCalls.push(message.type);return post.call(this,message,...args);
      }""")
    if dev or client.js("!!$id('strength-summary')"):
        options = client.js("Array.from($id('source-type').options, option => [option.value, option.textContent.trim()])")
        assert options == [
            ["", "음원 유형 선택"],
            ["suno_original", "Suno에서 만들었고 리마스터하지 않은 곡"],
            ["mastered", "이미 마스터링 또는 리마스터링을 거친 곡 (Suno에서 Remaster를 실행한 곡도 포함)"],
            ["unknown", "유형을 모르겠어"],
        ]
        for source, target, strength, compressor, history_hidden in [
            ("suno_original", "-14.0 LUFS", "중", "제안 없음", True),
            ("mastered", "원본 유지", "약", "제안 없음", True),
            ("unknown", "원본 유지", "약", "제안 없음", False),
        ]:
            client.change("#source-type", source)
            client.wait("!$id('reset').disabled && $id('settings-prompt').hidden", "proposal after analysis")
            default_goal = "−14 LUFS" if source == "suno_original" else "원본 음량 유지"
            label = client.js("document.querySelector('[data-key=goal] option[value=auto]').textContent")
            assert label.replace("-", "−") == f"유형별 기본값 ({default_goal})", label
            assert client.js("""[
                $id('target-summary').textContent, $id('strength-summary').textContent,
                $id('compressor-summary').textContent, $id('source-history-summary').hidden
            ]""") == [target, strength, compressor, history_hidden]
    else:
        client.change("#source-type", "unknown")
    assert client.js("workerCalls.includes('propose') && !workerCalls.includes('analyze')")
    mastering_requires_selection = client.js(
        "$id('plan-section').querySelector('.fold-title').textContent === '구간별 검사 및 마스터링 실행'"
    )
    if dev:
        assert mastering_requires_selection
    if mastering_requires_selection:
        assert client.js("$id('master').disabled && $id('plan-summary').textContent.includes('선택된 보정 없음')")
    assert client.js("$id('analysis-rows').textContent.includes('3:56.696')")
    assert client.js("document.querySelectorAll('[data-kind=local_spectral_correction]').length===1")
    new_burst_screen = client.js("!!$id('row-group-microburst')")
    if new_burst_screen:
        assert client.js("""(() => {
          const clicks = $id('row-group-declick'), bursts = $id('row-group-microburst');
          return !!(clicks.compareDocumentPosition(bursts) & Node.DOCUMENT_POSITION_FOLLOWING) &&
            [...document.querySelectorAll('[id^="row-click-"]')].every(row =>
              row.compareDocumentPosition(bursts) & Node.DOCUMENT_POSITION_FOLLOWING
            );
        })()""")
    assert not dev or new_burst_screen
    assert client.js("!document.querySelector('[data-kind=microburst]')")
    summary_text = client.js("$id('analysis-rows').textContent")
    assert client.js("$id('row-group-declick').querySelector('h4').textContent==='클릭음'")
    assert "고역 질감 완화" in summary_text
    assert client.js("""[...$id('analysis-rows').querySelectorAll('.analysis-group')].map(
        group=>group.dataset.section)""") == [
        "frequency", "noise", "leveler", "persistent", "local-tone",
        "subsonic", "dynamics", "stereo", "loudness", "extra",
    ]
    assert client.js("""$id('analysis-section-persistent').querySelector('.number').textContent==='04' &&
        $id('analysis-section-persistent').contains(document.querySelector('[data-key="dynamic-eq:on"]')) &&
        !$id('analysis-section-noise').textContent.includes('고역 잡음성 성분') &&
        $id('analysis-source-noise').textContent.includes('Suno에서 리마스터') &&
        !$id('row-suno-remaster')""")
    client.js("""window.limiting = document.querySelector('[data-key=allowLimit]');
        window.wave = $id('plan-timeline').querySelector('canvas');
        window.noiseGroup = $id('row-group-microburst');
        limiting.focus();
        limiting.click()""")
    client.wait("!$id('reset').disabled && $id('limiter-proposal').textContent.includes('원본 음량 유지')", "no target limiter reason")
    assert client.js("limiting.isConnected && document.activeElement===limiting && wave.isConnected && noiseGroup.isConnected")
    client.js("limiting.click()")
    client.wait("!$id('reset').disabled && !$id('limiter-proposal').textContent", "disable limiting")

    denoise_off = """!document.querySelector('[data-key="dynamic-eq:on"]').checked &&
      !document.querySelector('[data-key="dynamic-eq:strength"]')"""
    assert client.js(denoise_off)
    for key, label in [("eq-preview", "다이내믹 EQ"), ("eq-original", "원본 듣기")]:
        client.js(f"document.querySelector('[data-key={key}]').click()")
        client.wait(f"$id('mini-mode').textContent==='{label}' && !$id('audio').paused && Math.abs($id('audio').duration-6)<.01", key)
        client.click("mini-stop")
        assert client.js("$id('audio').paused")
    client.js("document.querySelector('[data-key=texture-pin]').click(); window.pinned=$id('listen-range').textContent")
    for method, name in [("wiener", "위너 필터"), ("subtract", "주파수별 차감"), ("static", "일반 EQ"), ("dynamic", "다이내믹 EQ")]:
        client.change("[data-key=texture-method]", method)
        client.wait(f"!$id('reset').disabled && $id('global-options').textContent.includes('{name}')", method)
        client.js("document.querySelector('[data-key=eq-preview]').click()")
        client.wait(f"$id('mini-mode').textContent==='{name}' && !$id('audio').paused", method)
        assert client.js("$id('listen-range').textContent===window.pinned")
        client.click("mini-stop")
    client.js("document.querySelector('[data-key=texture-pin]').click()")
    client.click("clear-range")
    assert client.js(denoise_off)
    assert "검토 후보 0개" in summary_text.replace(" \u00b7 ", " / ")
    assert client.js("""[...document.querySelectorAll('[data-key]')].find(x=>x.dataset.key==='eq:bass').value==='0'""")
    assert client.js("""!document.querySelector('[data-key="eq-bass:on"]')""")
    assert client.js("document.querySelector('[id^=row-local-eq-] input[type=checkbox]').disabled")
    assert client.js("$id('analysis-rows').textContent.includes('청취 구간 제안 3:56.696–3:58.846')")
    client.js("""document.querySelector('[data-key$=":suggested-listen"]').click()""")
    client.wait("$id('listen-range').textContent.includes('3:56.696–3:58.846')", "suggested range preview")
    client.click("mini-stop")
    client.js("""document.querySelector('[data-key$=":use-range"]').click()""")
    client.wait("!document.querySelector('[id^=row-local-eq-] input[type=checkbox]').disabled", "accept suggested range")
    assert client.js("!document.querySelector('[id^=row-local-eq-] input[type=checkbox]').checked")
    if dev:
        assert client.js("""document.querySelector('[id^="row-local-eq-"] select[data-key$=":strength"]').disabled""")
    client.js("document.querySelector('[id^=row-local-eq-] input[type=checkbox]').click()")
    if dev:
        assert client.js("""!document.querySelector('[id^="row-local-eq-"] select[data-key$=":strength"]').disabled""")
    assert client.js("document.querySelector('[data-kind=local_spectral_correction].planned')!==null")
    client.js("""document.querySelector('[data-key="dynamic-eq:on"]').click()""")
    assert not client.js(denoise_off)
    assert client.js("""document.querySelector('[data-key="global:dynamic-eq"]').checked""")
    client.js("""document.querySelector('[data-key="global:dynamic-eq"]').click()""")
    assert client.js(denoise_off)
    client.click("reset")
    client.wait("!$id('reset').disabled && document.querySelector('[id^=row-local-eq-] input[type=checkbox]').disabled",
                "restore unconfirmed range")
    assert client.js(denoise_off)
    if dev:
        client.change('[data-key="eq:bass"]', 1)
        client.wait("!$id('reset').disabled", "EQ proposal")
        assert client.js("""[...document.querySelectorAll('[data-key]')].find(x=>x.dataset.key==='eq-bass:on').checked===false""")
        client.click("reset")
        client.wait("!$id('reset').disabled", "reset to engine defaults")
        assert client.js("""[...document.querySelectorAll('[data-key]')].find(x=>x.dataset.key==='eq:bass').value==='0'""")
        assert client.js("!document.querySelector('[id^=row-burst-] input[type=checkbox]')")
    assert client.js("$id('download-wav').disabled")
    assert client.js("[...document.querySelectorAll('[data-key]')].filter(x=>x.dataset.key.startsWith('eq:')).length===4")
    client.change("[data-key=bands]", "seven")
    assert "초고역" in client.js("$id('analysis-rows').textContent")
    client.change("[data-key=bands]", "four")
    client.click("view-log")
    assert client.js("$id('report-dialog').open && $id('dialog-body').textContent.includes('원본 분석')")
    formatted_text = client.js("$id('dialog-body').textContent")
    client.click("log-raw")
    before_log = client.js("$id('dialog-body').textContent")
    for phrase in ["1 dB 이상 감쇠 예상 시간", "3:56.696", "음색 변화 점수 9.32점 (10점 만점)", "대표 구간",
                   "검토 후보 0개", "종합 판정: 원본 수정 권장", "17.89 dB"]:
        assert phrase in before_log and phrase in formatted_text, phrase
    for phrase in ["저역 컷 청취 제안", "고역 잡음성 성분 완화 (experimental)", "spectral_drop", "limited_improvement", "LOCAL_HIGH_FREQUENCY_RESIDUAL", "지속 고역 잔차"]:
        assert phrase not in before_log and phrase not in formatted_text, phrase
    client.click("copy-log")
    client.wait("$id('copy-status').textContent.length>0", "report copy")
    client.call("Input.dispatchKeyEvent", type="keyDown", key="Escape", code="Escape", windowsVirtualKeyCode=27)
    client.call("Input.dispatchKeyEvent", type="keyUp", key="Escape", code="Escape", windowsVirtualKeyCode=27)
    client.wait("!$id('report-dialog').open && document.activeElement===$id('view-log')", "Escape and focus restoration")
    client.click("download-json")
    client.click("download-log")
    before_json_path = downloads / "Meereslied.sugar-master.analysis.json"
    wait_until(before_json_path.is_file)
    saved = json.loads(before_json_path.read_text(encoding="utf-8"))
    assert saved["masteringSettings"]["policy"]["sourceType"] == "unknown"
    assert saved["masteringSettings"]["selections"] == []
    before = saved["before"]
    before_log_path = downloads / "Meereslied.sugar-master.analysis.log"
    wait_until(before_log_path.is_file)
    assert before_log_path.read_text(encoding="utf-8") == before_log
    client.change("#source-type", "suno_original")
    client.wait("!$id('reset').disabled && $id('target-summary').textContent.includes('-14')", "policy change")
    client.change('[data-key="eq:bass"]', -1)
    client.wait("""!$id('reset').disabled && !!document.querySelector('[data-key="eq-bass:on"]')""", "manual bass EQ")
    assert client.js("""!document.querySelector('[data-key="normalize:on"]').checked""")
    client.js("""document.querySelector('[data-key="normalize:on"]').click()""")
    assert client.js("!$id('row-suno-remaster')")
    for op in client.js("""[...document.querySelectorAll('[data-key$=":on"]:checked')].map(x=>x.dataset.key)"""):
        if op != "normalize:on":
            client.js(f'document.querySelector(\'[data-key="{op}"]\').click()')
    assert client.js("[...document.querySelectorAll('[data-key]')].find(x=>x.dataset.key==='normalize:on').checked")
    assert client.js("""(() => {
      const gain = () => document.querySelector('[data-key="global:normalize"]');
      const original = () => document.querySelector('[data-key="normalize:on"]');
      if (!gain().checked || !gain().parentElement.textContent.includes('+2.00 dB')) return false;
      gain().click();
      if (original().checked || !$id('master').disabled) return false;
      original().click();
      return gain().checked && !$id('master').disabled && $id('plan-summary').textContent.includes('전역 1개');
    })()""")
    client.click("master")
    if client.js("$id('review-dialog').open"):
        client.js("$id('review-dialog').querySelector('[value=accept]').click()")
    client.wait("!$id('download-wav').disabled", "verified master")
    client.wait("$id('report-dialog').open && $id('log-select').value==='master'", "automatic master report")
    assert client.js("""(() => {
      const body = $id('dialog-body');
      const heading = body.querySelector('[data-section="mastering-result"]');
      return heading.textContent==='마스터링 결과' && body.textContent.includes('출력 분석') &&
        Math.abs(heading.getBoundingClientRect().top - body.getBoundingClientRect().top) < 2;
    })()""")
    client.click("close-log")
    assert client.js("$id('master').disabled && $id('result-note').textContent.includes('현재 설정')")
    client.js("""window.savedResult = $id('result-body').firstElementChild;
        window.savedWave = $id('plan-timeline').querySelector('canvas');
        window.permission = document.querySelector('[data-key=allowLimit]');
        permission.click()""")
    client.wait("!$id('reset').disabled && $id('limiter-proposal').textContent.includes('추가로 피크')", "unneeded limiter")
    assert client.js("permission.isConnected && savedResult.isConnected && savedWave.isConnected && $id('master').disabled && $id('result-note').textContent.includes('현재 설정')")
    client.change("[data-key=goal]", "-10")
    client.wait("!$id('reset').disabled && $id('limiter-proposal').textContent.includes('원본 수정')", "source review first")
    assert not client.js("""document.querySelector('[data-key="limiter:on"]') !== null""")
    client.js("document.querySelector('[data-key=allowLimit]').click()")
    client.wait("!$id('reset').disabled && !$id('limiter-proposal').textContent", "remove limiter")
    client.change("[data-key=goal]", "auto")
    client.wait("!$id('reset').disabled && $id('master').disabled && $id('result-note').textContent.includes('현재 설정')", "original render restored")
    assert client.js("savedResult.isConnected && savedWave.isConnected")
    client.change("[data-key=bands]", "seven")
    assert client.js("$id('master').disabled")
    client.change("[data-key=bands]", "four")
    toggle_eq = """document.querySelector('[data-key="eq-bass:on"]').click()"""
    client.js(toggle_eq)
    client.wait("!$id('master').disabled && $id('result-note').textContent.includes('이전 설정')", "changed master plan")
    client.js(toggle_eq)
    client.wait("$id('master').disabled && $id('result-note').textContent.includes('현재 설정')", "restored master plan")
    client.click("view-log")
    assert client.js("$id('report-dialog').open && $id('dialog-body').scrollTop===0")
    client.change("#log-select", "after")
    assert client.js("$id('dialog-body').textContent.includes('출력 분석')")
    client.click("close-log")
    client.click("download-log")
    output_path = downloads / "Meereslied.sugar-master.output.log"
    wait_until(output_path.is_file)
    client.click("view-log")
    client.change("#log-select", "master")
    client.click("close-log")
    client.click("download-wav")
    client.click("download-json")
    client.click("download-log")
    wav_path = downloads / "Meereslied.sugar-master.wav"
    master_path = downloads / "Meereslied.sugar-master.result.json"
    wait_until(wav_path.is_file)
    wait_until(master_path.is_file)
    result_path = downloads / "Meereslied.sugar-master.result.log"
    wait_until(result_path.is_file)
    master_log = result_path.read_text(encoding="utf-8")
    output_log = output_path.read_text(encoding="utf-8")
    assert "마스터링 결과" not in before_log and "마스터링 결과" not in output_log
    assert "═" * 88 + "\n  마스터링 결과\n" + "═" * 88 in master_log
    assert output_log[output_log.index("출력 분석") :].strip() in master_log
    report = json.loads(master_path.read_text(encoding="utf-8"))
    assert report["before"] == before, "Policy reevaluation changed the audio measurements"
    assert [op["type"] for op in report["appliedOperations"]] == ["normalize"]
    gain = report["appliedOperations"][0]["actualSettings"]["gainDb"]
    assert abs(gain - 2.002) < .02
    assert abs(report["after"]["loudness"]["integratedLufs"] - (-14)) < .05
    assert report["verification"]["status"] != "failed"
    assert wav_path.open("rb").read(12)[8:] == b"WAVE"
    assert client.js("$id('result-body').textContent.includes('실제 적용 범위')")
    client.js("document.querySelector('[data-mode=b]').click()")
    client.wait("$id('audio').readyState>=1", "master playback ready")
    client.js("$id('seek').value=32;$id('seek').dispatchEvent(new Event('input'));$id('play').click()")
    client.wait("!$id('audio').paused && $id('audio').currentTime>=32", "master playback and scrub")
    client.js("document.querySelector('[data-mode=a]').click()")
    client.wait("$id('audio').readyState>=1 && $id('audio').currentTime>=32", "aligned A/B")
    client.js("$id('audio').pause();document.querySelector('[data-kind=local_spectral_correction]').click()")
    client.wait("$id('listen-range').textContent.includes('3:56')", "candidate listening")
    client.js("window.scrollTo(0,0)")
    client.wait("!$id('mini-player').hidden && getComputedStyle($id('mini-player')).position==='fixed'", "floating mini player")
    client.click("mini-stop")
    assert client.js("$id('audio').paused && $id('mini-play').textContent===$id('play').textContent")
    assert client.js("$id('mini-play-range').textContent==='구간 재생' && $id('play').textContent==='전체 재생'")
    client.click("mini-play-range")
    client.wait("!$id('audio').paused && $id('play-range').textContent==='일시 정지'", "range replay")
    client.click("play")
    client.wait("!$id('audio').paused && $id('audio').currentTime<2 && !$id('listen-range').textContent", "whole song from start")
    assert client.js("$id('play-range').disabled && $id('mini-play-range').disabled && $id('mini-play').textContent==='일시 정지'")
    client.click("mini-stop")
    client.js("document.querySelector('[data-kind=local_spectral_correction]').click()")
    client.click("stop")
    client.js("$id('listen').scrollIntoView()")
    client.wait("$id('mini-player').hidden", "mini hides when full player is visible")

    client.js("$id('audio').pause();$id('loop').checked=true;document.querySelector('[data-mode=diff]').click()")
    assert client.js("""document.querySelector('[data-mode=diff]').textContent==='차분 (A − B)'""")
    client.wait("$id('diff-hint').hidden===false && $id('audio').readyState>=1 && $id('audio').duration<2", "local matched difference")

    print("Meereslied browser render, audio and downloads passed", flush=True)

    if dev:
        # Call the public engine directly with the exact UI options and compare WAV bytes and report data.
        direct = client.js("""(async()=>{
          const e=await import('/src/index.js'), audio=await e.decodeWav(testFile);
          const r=await e.runMastering(audio,{analysisOptions:{includeTransitions:true,spectral:false},
            policyOptions:{sourceType:'suno_original',truePeakCeilingDbtp:-1,allowLimiting:false,
              eqGains:{},stereoWidthScale:1,repairRanges:{}},selections:[{id:'normalize',strength:'weak'}],
            outputOptions:{bitDepth:24}});
          const digest=await crypto.subtle.digest('SHA-256',await r.wav.blob.arrayBuffer());
          return {fingerprint:r.report.after.info.audioFingerprint,operations:r.report.appliedOperations,
            verification:r.report.verification,sha:[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('')};
        })()""", True)
        from hashlib import sha256
        assert direct["fingerprint"] == report["after"]["info"]["audioFingerprint"]
        assert direct["operations"] == report["appliedOperations"]
        assert direct["verification"] == report["verification"]
        assert direct["sha"] == sha256(wav_path.read_bytes()).hexdigest()
        print("Public engine report and WAV SHA-256 match", flush=True)

    if not quick:
        wav_path.unlink()
        client.change("#bit-depth", 16)
        client.wait("$id('task-status').textContent==='WAV 형식 변경 완료'", "verified 16-bit re-export")
        assert client.js("!$id('report-dialog').open")
        client.click("download-wav")
        wait_until(wav_path.is_file)
        assert int.from_bytes(wav_path.open("rb").read(36)[34:36], "little") == 16
        client.change("#source-type", "mastered")
        client.wait("$id('result-note').textContent.includes('이전 설정')", "stale result marker")
        client.file(samples / "Nachhall.wav")
        client.wait("!$id('source-type').disabled && /Nachhall/.test($id('file-name').textContent)", "new source")
        assert client.js("$id('source-type').value==='' && $id('retry-analysis').hidden")
        assert client.js("$id('download-wav').disabled && $id('results').hidden")
        assert client.js("!$id('cancel').hidden")
        client.change("#source-type", "suno_original")
        client.change("#source-type", "mastered")
        client.wait("$id('task-status').textContent.startsWith('음원 분석 완료') && !$id('reset').disabled", "Nachhall analysis")
        assert client.js("$id('source-type').value==='mastered' && $id('source-hint').hidden")
        assert client.js("!document.querySelector('[data-kind=local_spectral_correction]')")
        assert client.js("""(() => {
          const clusters = () => [...document.querySelectorAll('.burst-cluster')];
          if (clusters().length !== 1 || !$id('row-group-microburst').textContent.includes('청취 권장 1구간 (검토 후보 1개)')) return false;
          const group = () => clusters()[0];
          group().open = true;
          const head = () => group().previousElementSibling;
          head().querySelector('button.text-button').click();
          if (!head().classList.contains('highlighted')) return false;
          head().querySelector('[data-key^="batch-select"]').click();
          const checked = () => document.querySelectorAll('.burst-cluster input:checked').length;
          if (!group().open || checked() !== 1) return false;
          group().querySelector('input:checked').click();
          if (checked() !== 0) return false;
          head().querySelector('[data-key^="batch-clear"]').click();
          return checked() === 0;
        })()""")
        client.click("mini-stop")
        client.click("download-json")
        second = downloads / "Nachhall.sugar-master.analysis.json"
        wait_until(second.is_file)
        data = json.loads(second.read_text(encoding="utf-8"))["before"]
        assert all(event["anomalyLevel"] != "high" for event in data["discontinuities"])
        [burst] = data["noise"]["bursts"]
        assert abs(burst["timeSec"] - 70.787) < .001
        evidence = max(burst["regions"], key=lambda x: x["score"])["evidence"]
        assert abs(evidence["highDbfs"] + 25.754) < .01 and evidence["durationMs"] == 25.5
        print(f"Nachhall: {data['loudness']['integratedLufs']:.3f} LUFS, 0 high anomalies", flush=True)

        # Repeat a real transient so marker switching and batch selection still cover two events.
        pair = downloads / "burst-pair.wav"
        with wave.open(str(samples / "Nachhall.wav")) as src, wave.open(str(pair), "wb") as dst:
            dst.setparams(src.getparams())
            src.setpos(69 * src.getframerate())
            dst.writeframes(src.readframes(3 * src.getframerate()) * 2)
        client.file(pair)
        client.wait("$id('file-name').textContent.includes('burst-pair') && !$id('source-type').disabled", "burst pair")
        client.change("#source-type", "suno_original")
        client.wait("$id('task-status').textContent.startsWith('음원 분석 완료') && !$id('reset').disabled", "pair analysis")
        assert client.js("$id('row-suno-remaster').textContent.includes('Natural, Boost, Clarity')")
        expected_bursts = 2
        assert client.js(f"document.querySelectorAll('[data-kind=microburst]').length==={expected_bursts}")
        assert client.js("""(() => {
          const marks = $id('plan-timeline').querySelectorAll('[data-kind=microburst]');
          const first = $id('row-' + marks[0].dataset.operation);
          const second = $id('row-' + marks[1].dataset.operation);
          marks[0].click();
          if (!first.classList.contains('highlighted') || !first.closest('.burst-cluster').open) return false;
          second.closest('.burst-cluster').open = true;
          second.querySelector('button.text-button').click();
          return $id('analysis-rows').querySelectorAll('.highlighted').length === 1 &&
            second.classList.contains('highlighted') && marks[1].classList.contains('active') &&
            !marks[0].classList.contains('active');
        })()""")
        client.click("mini-stop")
        client.js("""[...$id('plan-list').querySelectorAll('summary')].find(x=>x.textContent.startsWith('마이크로 버스트')).parentElement.open=true""")
        client.wait("$id('plan-list').querySelectorAll('td').length>0", "candidate table")
        assert client.js(f"$id('plan-list').querySelectorAll('tbody tr').length==={expected_bursts}")
        client.js("""$id('plan-list').querySelector('[data-key="batch-select:microburst"]').click()""")
        assert client.js(f"$id('plan-list').textContent.includes('마이크로 버스트: {expected_bursts} / {expected_bursts} 선택')")
        client.js("""$id('plan-list').querySelector('[data-key="batch-clear:microburst"]').click()""")
        assert client.js(f"$id('plan-list').textContent.includes('마이크로 버스트: 0 / {expected_bursts} 선택')")

        client.js("document.querySelector('[id^=row-burst-] input[type=checkbox]').click()")
        assert client.js("document.querySelector('[id^=row-burst-] input[type=checkbox]').checked")
        client.click("reset")
        client.wait("!$id('reset').disabled && !document.querySelector('[id^=row-burst-] input[type=checkbox]').checked", "reset pair")

        client.js("""{
          const bytes=new ArrayBuffer(44+16000), header=new DataView(bytes);
          const tag=(p,text)=>[...text].forEach((c,i)=>header.setUint8(p+i,c.charCodeAt(0)));
          const u16=(p,v)=>header.setUint16(p,v,true), u32=(p,v)=>header.setUint32(p,v,true);
          tag(0,'RIFF'); u32(4,bytes.byteLength-8); tag(8,'WAVE');
          tag(12,'fmt '); u32(16,16); u16(20,1); u16(22,1); u32(24,8000);
          u32(28,16000); u16(32,2); u16(34,16); tag(36,'data'); u32(40,16000);
          const transfer=new DataTransfer();
          transfer.items.add(new File([bytes],'silence-fixture.wav',{type:'audio/wav'}));
          $id('drop-zone').dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));
        }""")
        client.wait("!$id('source-type').disabled && /silence-fixture/.test($id('file-name').textContent)", "valid WAV drop")
        assert client.js("$id('source-type').value==='' && $id('retry-analysis').hidden")
        client.change("#source-type", "unknown")
        client.wait("!$id('reset').disabled", "silence fixture analysis")
        assert client.js("$id('analysis-rows').textContent.includes('통합 음량 측정 불가')")
        assert client.js("$id('plan-summary').textContent.includes('선택된 보정 없음')")
        client.click("master")
        if mastering_requires_selection:
            assert client.js("$id('master').disabled && !$id('review-dialog').open && $id('download-wav').disabled")
        else:
            assert client.js("$id('review-dialog').open")
            client.js("$id('review-dialog').querySelector('[value=accept]').click()")
            client.wait("!$id('download-wav').disabled", "unprocessed WAV export")
            client.click("download-wav")
            no_op = downloads / "silence-fixture.sugar-master.wav"
            wait_until(no_op.is_file)
            assert not any(no_op.read_bytes()[44:])

    assert not client.errors, client.errors
    print(f"Meereslied: {before['loudness']['integratedLufs']:.3f} → "
          f"{report['after']['loudness']['integratedLufs']:.3f} LUFS; gain {gain:+.3f} dB", flush=True)


def verify_clipping_section(client, wav, downloads):
    client.file(wav)
    client.wait("!$id('source-type').disabled && /Blackest Eyes/.test($id('file-name').textContent)", "clipping reference loaded")
    client.change("#source-type", "unknown")
    client.wait("$id('assessment').dataset.status==='source_revision_recommended'", "full-scale clipping finding")
    panel = client.js("""[...document.querySelectorAll('.analysis-group')].find(
        group => group.querySelector('.fold-title').textContent === '음량 및 피크'
    ).id""")
    assert client.js(f"$id('{panel}').querySelector('summary .section-flag.issue').textContent.includes('★')")
    assert client.js(f"$id('{panel}').textContent.includes('−0.1 dBFS 근접 구간')")
    client.js(f"$id('{panel}').querySelector('summary').click()")
    assert client.js(f"!$id('{panel}').open")
    client.change("#source-type", "mastered")
    client.wait("!$id('source-type').disabled", "policy update")
    assert client.js(f"!$id('{panel}').open")
    client.js(f"""$id('assessment-reasons').querySelector('a[href="#{panel}"]').click()""")
    assert client.js(f"$id('{panel}').open && document.activeElement===$id('{panel}').querySelector('summary')")
    client.js(f"$id('{panel}').querySelector('.pair details summary').click()")
    assert client.js(f"$id('{panel}').querySelector('.pair details[open] table tbody tr').textContent.includes('0:23.30')")
    client.js("$id('plan-section').querySelector('summary').click()")
    assert client.js("!$id('plan-section').open")
    client.js("$id('plan-section').querySelector('summary').click()")
    assert client.js("$id('plan-section').open")
    client.click("download-json")
    path = downloads / (wav.stem + ".sugar-master.analysis.json")
    wait_until(path.is_file)
    report = json.loads(path.read_text(encoding="utf-8"))
    before = report["before"]
    assert before["qc"]["clipEvents"] == 1787
    assert before["qc"]["longestHardClipRun"] == 27
    assert before["qc"]["hardClipEvents"] > 1500
    assert abs(before["loudness"]["truePeakDbtp"] - 2.232) < .01
    assert not client.errors, client.errors
    print(f"Blackest Eyes full-scale runs: {before['qc']['hardClipEvents']}; "
          f"near full scale: {before['qc']['clipEvents']}; True Peak: {before['loudness']['truePeakDbtp']:.3f} dBTP", flush=True)

def listening(client, base):
    client.wait("!!document.querySelector('.texture-test')", "Sugar Master listening link")
    assert client.js("""(() => {
      const a=document.querySelector('#analysis-section-persistent .texture-test');
      return a.target==='_blank' && a.relList.contains('noopener') &&
        a.href===location.origin+'/listen/?dev=1';
    })()""")
    # Exercise migration using a short public excerpt, without a private sample library.
    client.file(Path(__file__).resolve().parents[2] / "listen/audio/0-original.wav")
    client.wait("document.getElementById('cache-status').textContent.includes('MB')", "cached excerpt")
    client.js("""(async()=>{
      const cache=await import('/src/ui/analysis-cache.js');
      const record=await cache.readCachedAnalysis();
      record.before.algorithmVersion='previous';
      await cache.cacheAnalysis(record);
    })()""", True)
    for attempt in range(2):
        client.call("Page.navigate", url=base+f"/src/ui/?resume=1&attempt={attempt}")
        client.wait(f"location.search.endsWith('attempt={attempt}') && document.getElementById('task-status')?.textContent.startsWith('저장된 분석 복원 완료')", "restore excerpt")
        assert client.js("""(async()=>{
          const cache=await import('/src/ui/analysis-cache.js');
          const {ALGORITHM_VERSION}=await import('/src/version.js');
          const record=await cache.readCachedAnalysis();
          if(record.before.algorithmVersion!==ALGORITHM_VERSION)return false;
          if(location.search.endsWith('attempt=0')){
            record.before.restoreMarker=true;
            await cache.cacheAnalysis(record);
          }
          return record.before.restoreMarker===true;
        })()""", True)
    client.call("Page.navigate", url=base+"/listen/?dev=1")
    client.wait("document.querySelector('#steps')?.children.length===12", "12 comparisons")
    assert client.js("document.querySelector('.home').href===location.origin+'/src/ui/'")
    client.call("Emulation.setDeviceMetricsOverride", width=360, height=800, deviceScaleFactor=1, mobile=True)
    assert client.js("document.documentElement.scrollWidth<=innerWidth")
    client.wait("peaks[0]?.length===150", "original waveform")
    client.js("""(async()=>{
      for(let i=0;i<100;i++){
        const {pairs}=fresh();
        if(new Set(pairs.map(p=>p.join())).size!==12)throw Error('orientation');
        for (const six of [pairs.slice(0,6),pairs.slice(6)])
          if(new Set(six.map(p=>p.slice().sort().join())).size!==6)throw Error('pair');
      }
      await play(0);
    })()""", True)
    assert client.js("$('review').hidden && sources.length===2 && sources.every(s=>!s.loop) && peaks[0].some(v=>v>3)")
    client.wait("heard[0] && $('va').disabled", "first audition")
    client.js("$('pause').click()")
    client.call("Page.reload")
    client.wait("location.pathname==='/listen/' && document.querySelector('#rest')?.hidden===false", "saved pause")
    client.js("$('resume').click()")
    client.js("""(async()=>{
      const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      for(let i=0;i<12;i++){
        await play(0); await wait(600);
        const t=start;
        if(!heard[0] || !$('va').disabled) throw Error('A '+i);
        await play(1); await wait(600);
        if(!heard[1] || $('vb').disabled || start!==t)throw Error('B '+i);
        $(['va','tie','vb'][i%3]).click();
        if(active!==-1 || state.votes.length!==i+1)throw Error('vote');
      }
    })()""", True)
    assert client.js("""finished() && !$('results').hidden && $('reveal').children.length===12 &&
      [...$('rank').rows].every(r=>[...r.cells].slice(1).reduce((s,c)=>s+Number(c.textContent),0)===6)
      && document.documentElement.scrollWidth<=innerWidth""")
    client.js("""(async()=>{
      if(!$('blind').hidden || $('review').hidden || $('review').children.length!==5)throw Error('controls');
      for(const clip of [0,1]){
        $('clip').value=clip; $('clip').onchange();
        if(sources.length || !$('download').href.endsWith('/'+clip+'-original.wav'))throw Error('clip');
        await play(0);
        const t=start;
        for(let i=0;i<5;i++){
          await play(i);
          if(!sources[i].loop || sources[i].buffer!==await audio(clip,i) || start!==t ||
            $('review').children[i].getAttribute('aria-pressed')!=='true')throw Error('review');
        }
      }
      await new Promise(resolve=>setTimeout(resolve,6200));
      if(active!==4 || ctx.currentTime-start<6)throw Error('loop');
      stop();
      state.votes=state.pairs.map(([a,b])=>Number(a>b));render();
      if(!$('byClip').textContent.includes('같은 방식 선택 6쌍'))throw Error('same');
      state.votes.fill(0);render();
      if(!$('byClip').textContent.includes('선택이 바뀜 6쌍'))throw Error('split');
      state.votes.fill(2);render();
      if(!$('scoreline').textContent.includes('모두 비슷'))throw Error('tie');
    })()""", True)
    client.call("Page.navigate", url=base+"/sugar-master/listen/")
    client.wait("document.querySelector('#steps')?.children.length===12 && location.pathname.startsWith('/sugar-master/')", "Pages path")
    assert client.js("document.querySelector('.home').href===location.origin+'/sugar-master/'")
    assert client.js("(async()=>{await play(0);return sources.length===5})()", True)
    assert not client.errors, client.errors


def check_codecs(client, samples, folder, ffmpeg):
    """Compare playback PCM for a real excerpt transcoded to each supported format."""
    client.wait("document.querySelectorAll('.pair').length>=8", "codec workspace")
    client.js("globalThis.$id=id=>document.getElementById(id)")
    assert client.js("$id('file-input').accept==='.wav,.flac,.wv'")
    ref = None
    for ext in ["wav", "flac", "wv", "flac"]:
        path = folder / ("excerpt." + ext)
        if not path.exists():
            subprocess.run([ffmpeg, "-loglevel", "error", "-i", str(samples / "Nachhall.wav"),
                            "-t", "6", "-sample_fmt", "s16p" if ext == "wv" else "s16",
                            str(path)], check=True)
        if ext == "wv":
            # Exercise drop handling without triggering the normal picker handler.
            client.js("""$id('file-input').addEventListener('change', e => {
              e.stopImmediatePropagation();
              const data = new DataTransfer();
              data.items.add(e.target.files[0]);
              $id('drop-zone').dispatchEvent(new DragEvent('drop', {bubbles:true, dataTransfer:data}));
            }, {once:true, capture:true})""")
        client.file(path)
        client.wait("!$id('error').hidden || ($id('task-status').textContent.startsWith('음원 분석 완료') && "
                    f"$id('file-name').textContent==='excerpt.{ext}')", ext)
        assert client.js("$id('error').hidden"), client.js("$id('error').textContent")
        digest = client.js("""(async()=>{
          const {decodeWav}=await import('/src/io/wav.js');
          const pcm=await decodeWav(await (await fetch($id('audio').src)).arrayBuffer());
          if(pcm.length!==288000||pcm.numChannels!==2||pcm.sampleRate!==48000)throw Error('format');
          return Promise.all(pcm.channels.map(async ch=>Array.from(new Uint8Array(
            await crypto.subtle.digest('SHA-256',ch)))));
        })()""", True)
        if ref is None:
            ref = digest
        assert digest == ref, ext
    client.call("Page.navigate", url=client.js("location.origin+'/src/ui/?resume=1'"))
    client.wait("document.querySelector('#task-status')?.textContent.startsWith('저장된 분석 복원 완료') && "
                "document.querySelector('#audio').readyState>=1", "compressed input restore")
    assert client.js("document.querySelector('#file-name').textContent==='excerpt.flac'")
    assert client.js("document.querySelector('#audio').duration===6")
    print("WAV, FLAC, WV original playback PCM matches", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--chrome", required=True)
    parser.add_argument("--samples", type=Path)
    parser.add_argument("--mode", choices=["dev", "pages", "file", "listening"], default="dev")
    parser.add_argument("--codec-ffmpeg", help="Run the online lossless input test using this FFmpeg executable")
    parser.add_argument("--quick", action="store_true")
    parser.add_argument("--clipping-sample", type=Path)
    args = parser.parse_args()
    if args.codec_ffmpeg and args.mode != "dev":
        parser.error("--codec-ffmpeg requires dev mode")
    if args.mode != "listening" and not args.samples:
        parser.error("--samples is required for mastering checks")
    root = Path(__file__).resolve().parents[2]
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticHost, directory=str(root))) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_port}"
        url = {"listening": base + "/src/ui/", "dev": base + "/src/ui/", "pages": base + "/sugar-master/", "file": (root / "index.html").as_uri()}[args.mode]
        with tempfile.TemporaryDirectory(prefix="sugar-ui-browser-", ignore_cleanup_errors=True) as profile:
            directory = Path(profile)
            downloads = directory / "downloads"
            downloads.mkdir()
            process = subprocess.Popen([args.chrome, "--headless", "--no-first-run", "--disable-background-networking",
                "--disable-component-update", "--remote-debugging-port=0", "--user-data-dir=" + profile, url],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                active = directory / "DevToolsActivePort"
                wait_until(active.is_file, 25)
                port = active.read_text(encoding="utf-8").splitlines()[0]
                def target():
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=10) as response:
                        return next((tab for tab in json.load(response) if unquote(tab["url"]) == unquote(url)), None)
                tab = wait_until(target, 25)
                with closing(websocket.create_connection(tab["webSocketDebuggerUrl"], timeout=180, suppress_origin=True)) as socket:
                    client = DevTools(socket)
                    client.call("Runtime.enable")
                    if args.mode == "file":
                        client.call("Network.enable")
                        client.call("Network.emulateNetworkConditions", offline=True, latency=0,
                                    downloadThroughput=0, uploadThroughput=0)
                    if args.codec_ffmpeg:
                        check_codecs(client, args.samples, downloads, args.codec_ffmpeg)
                    elif args.mode == "listening":
                        listening(client, base)
                    else:
                        run(client, args.samples, downloads, args.mode == "dev", args.quick)
                    if args.clipping_sample:
                        verify_clipping_section(client, args.clipping_sample, downloads)
                    socket.send(json.dumps({"id":client.index + 1, "method":"Browser.close"}))
                    process.wait(timeout=12)
            finally:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=15)
        server.shutdown()
    print(f"UI smoke passed ({args.mode})")


if __name__ == "__main__":
    main()
