# Sugar Master

WAV, FLAC, 무손실 WavPack(.wv) 파일을 브라우저에서 분석하고, 원하는 보정만 골라 적용할 수 있어. 원본과 마지막으로 검증을 통과한 출력을 비교해 들을 수 있어. 선택을 바꾸면 마지막 출력에 이전 설정으로 실행한 결과라는 표시가 붙어.

웹은 모노와 스테레오를 지원하고 결과는 WAV로 저장해. WAV는 오프라인에서도 열 수 있어. FLAC이나 무손실 WV 파일을 선택하거나 끌어다 놓으면 해당 형식의 디코더만 jsDelivr에서 받아. 음원은 전송하지 않아. 같은 Worker에서 디코더를 재사용해. 새로고침 후 저장한 분석을 복원할 때도 원본을 읽기 위해 인터넷 연결이 필요할 수 있어.

## 개발 화면 열기

저장소 루트에서 정적 서버를 실행하고 브라우저에서 [개발 화면](http://127.0.0.1:8080/src/ui/)을 열어.

```sh
python tools/dev-server.py
```

개발 화면은 `src/ui/index.html`, CSS, JavaScript 모듈을 직접 읽어. 음원을 열면 분석이 자동으로 시작돼. 음원 유형 없이도 종합 판정과 분석 결과를 볼 수 있어. 분석 중이나 완료 후에 유형을 고르면 기존 측정값으로 보정 제안을 만들고 마스터링을 준비해. 분석을 취소한 뒤에는 ‘분석 다시 시도’를 누르면 돼. 작업은 브라우저 Worker가 실행하고 파일은 기기 안에 머물러. 개발 화면의 모듈과 Worker는 HTTP로 제공해야 해.

## 고역 질감 A/B 테스트

[Nachhall 청취 테스트](./listen/)에서 네 가지 고역 보정 방식을 이름을 가린 채 비교할 수 있어. 개발 서버에서는 [테스트 열기](http://127.0.0.1:8080/listen/?dev=1)를 눌러. 6초 구간 두 곳(1:46.318, 1:52.544)에서 6쌍씩, 총 12쌍을 듣고 어느 쪽이 편한지 선택해. 정해진 우열은 없어. 기록은 해당 브라우저에만 저장돼.

배포할 때는 `listen/` 폴더와 그 안의 WAV 파일도 함께 올려. 음원은 메인 HTML에 포함되지 않아. 보정 알고리즘이 바뀌면 프로젝트 루트에서 아래 명령으로 발췌본을 갱신하고 청취 기록 키도 바꿔.

```sh
deno run --allow-read --allow-write=listen/audio tools/render-listening.js "Nachhall.wav"
```

## CLI로 WAV, FLAC, 무손실 WavPack 분석하기

```sh
deno task analyze --source-type suno_original "*.wav"
deno task analyze -s mastered "track 1.flac" "track 2.wv"
deno task analyze -s mastered "album"
```

저장소 루트에서 실행해. `deno task analyze`는 파일 읽기와 쓰기를 허용하고 환경 변수 접근을 차단해. 직접 실행할 때는 `deno run --allow-read --allow-write --deny-env tools/cli.js analyze` 뒤에 같은 인수를 붙이면 돼.

폴더 경로만 지정하면 그 폴더 바로 아래의 WAV, FLAC, WV를 분석해. 하위 폴더는 건너뛰고, 여러 입력에 중복된 파일은 한 번만 분석해.

FLAC과 무손실 WV는 처음 사용할 때 Deno가 형식별 디코더를 npm에서 받아 캐시해. 이후에는 오프라인에서도 실행할 수 있어. 원본을 메모리에서 디코딩하므로 별도의 WAV 파일이나 FFmpeg 설치가 필요 없어. 모노와 스테레오 PCM을 지원해. 손실 및 하이브리드 WV, WVC 보정 파일, DSD는 제외해.

`--source-type` 또는 `-s`로 지정한 음원 유형은 한 번에 입력한 모든 파일에 적용돼. 분석 결과는 터미널과 각 음원 옆의 `.sugar-master.analysis.log` 파일에 기록해. 같은 이름이 있으면 확장자 앞에 `.2`, `.3` 순으로 번호를 붙여.

| 값 | 음원 유형 | 기본 목표 음량 |
|---|---|---|
| `suno_original` | Suno에서 만들고 리마스터하지 않은 곡 | −14 LUFS |
| `mastered` | 이미 마스터링 또는 리마스터링을 거친 곡 (Suno에서 Remaster를 실행한 곡도 포함) | 원본 유지 |
| `unknown` (기본값) | 유형을 모르는 곡 | 원본 유지 |

## CLI 마스터링

```powershell
deno task master -s suno_original "곡.wav"
deno task master --denoise weak "곡.flac"
deno task master --denoise all --out-dir "비교" "앨범"
```

기본 실행은 웹에서 처음 선택된 보정만 적용해. `--denoise`를 쓰면 다른 보정과 목표 음량 조정을 빼고 고역 잡음성 성분 완화만 비교해. 이 실험에서는 수동 완화에만 음원 유형과 관계없이 weak, medium, strong을 지정할 수 있어. all은 같은 원본에서 각각 처리하고 터미널에서 평균과 최대 감쇠량을 비교해. 이 수치는 처리 마스크의 감쇠량이야. 실제 잡음만 분리해서 측정한 값과 다를 수 있어.

결과는 원본 옆이나 `--out-dir` 폴더에 24비트 PCM WAV와 결과 로그로 저장해. 비교용 파일에는 `.denoise-weak`처럼 강도가 붙어. 폴더와 패턴으로 마스터링할 때 기존 Sugar Master 출력 WAV는 건너뛰어. 적용된 보정이 없거나 검증에 실패하면 로그만 남겨. 원본과 기존 결과는 덮어쓰지 않아.

## 저장 파일명

웹과 CLI에서 원본 `곡명.wav`의 이름을 아래와 같이 사용해. 웹 보고서는 LOG와 JSON을 지원하고 CLI는 분석 또는 마스터링 결과 LOG를 저장해.

| 내용 | 파일명 |
|---|---|
| 원본 분석과 보정 제안 | `곡명.sugar-master.analysis.log` |
| 마스터링 통합 보고서 | `곡명.sugar-master.result.log` |
| 출력 분석만 | `곡명.sugar-master.output.log` |
| 마스터링한 WAV | `곡명.sugar-master.wav` |

4번 고역 질감 완화는 기본으로 꺼져 있고 종합 판정에 영향을 주지 않아. 보정 방식을 바꾸면서 같은 부분을 비교하려면 ‘현재 청취 구간 고정’을 체크해. 미리듣기에는 선택한 방식만 적용해. 마스터링할 때는 앞선 보정으로 입력이 바뀌면 계산을 다시 해.

| 보정 방식 | textureMethod | 동작 |
|---|---|---|
| 다이내믹 EQ | dynamic | 앞뒤 1초보다 두드러진 고역을 최대 2.69 dB 줄여. |
| 위너 필터 | wiener | 시간적으로 평활한 파워와 추정 잡음의 비율로 게인을 정해. |
| 주파수별 차감 | subtract | 각 주파수의 입력 파워에서 추정 잡음을 빼. |
| 일반 EQ | static | 전곡에 일정한 EQ 곡선을 적용해. |

다이내믹 EQ의 1 dB 이상 감쇠 예상 시간이 곡의 10% 이상이고 가장 강한 연속 6초 평균이 1 dB 이상일 때 청취를 권장해. 일반 EQ는 같은 구간을 사용해. 위너 필터와 주파수별 차감은 3초 간격으로 6초 동안의 주파수별 파워 하위 20% 지점을 구하고 보간해. 최대 3 dB까지 감쇠하며 고역 에너지 감소가 가장 큰 6초를 뽑아. 네 방식 모두 다이내믹 EQ의 전곡 6–12 kHz 예상 에너지 감소량을 목표로 해. 실제 WAV의 감소량과 개별 구간 음량은 다를 수 있어.

분석 결과는 `noise.dynamicEq.methods`에 있어. `proposeMastering`에 `textureMethod`를 전달하고 `dynamic-eq`를 명시적으로 선택해. CLI의 `--denoise`는 별도 비교용 기존 처리야.

## 화면과 로그 문구 수정

웹 화면과 CLI가 쓰는 한국어 문구는 `src/i18n/`에 있어.

- `ko.js`에서 판정, 분석 소견, 보정 이름, 측정값, 검증 경고와 CLI 안내를 수정해.
- `ko-ui.js`에서 버튼, 작업 상태, 화면 안내를 수정해. HTML의 `data-i18n`은 이 파일의 키를 가리켜. 자식 요소 앞에 붙이는 문구는 `data-i18n-prepend`, 접근성 이름은 `data-i18n-aria`로 연결해.
- `ko-help.js`에서 분석 방식과 종합 판정 툴팁을 수정해. 계산에 쓰는 기준값은 엔진에서 받아.
- `format.js`에서 시간, 구간, 점수 같은 표시 형식을 관리해. 웹의 서식 있는 보고서와 원시 LOG, CLI는 `src/reports/content.js`에서 같은 보고서 항목을 받아. 프로그램에서 결과를 읽을 때는 JSON의 코드와 수치를 사용해.

현재 제공하는 언어는 한국어야. 다른 언어를 추가할 때는 세 한국어 파일과 같은 키와 함수 인수를 갖는 언어 파일을 만들고, `src/i18n/index.js`의 모듈 경로와 `locale`을 함께 바꿔. 웹, Worker, CLI는 같은 설정을 사용해.

## 정적 배포

개발과 테스트가 끝난 뒤 Deno 2.8 이상에서 저장소 루트의 `index.html`을 생성해. 처음 빌드할 때는 Deno가 번들러를 내려받을 수 있어.

```sh
deno run --allow-read --allow-run --allow-write=index.html tools/build-ui.js
deno run --allow-read --allow-run tools/build-ui.js --check
```

루트 `index.html`을 더블클릭하면 서버 없이 실행돼. FLAC과 WV 디코더는 HTML에 포함되지 않아. GitHub Pages에서는 배포 브랜치의 루트 디렉터리를 게시 소스로 지정하면 같은 파일이 열려. 브라우저가 자동 재생을 제한하면 재생 버튼을 눌러. 클립보드 권한이 없으면 로그 창에서 원시 텍스트를 선택해 직접 복사할 수 있어.

국소 후보의 일괄 선택은 엔진이 허용한 범위만 적용하고, 기존 계획과 충돌하는 후보는 건너뛰어. 큰 재생기가 화면 밖으로 나가면 같은 오디오를 제어하는 미니 재생기가 나타나.

120 Hz 아래의 합산 모노 에너지 비중이 35%를 넘으면 저역 EQ −1 dB를 비교 청취용으로 제안해. 직접 선택하면 적용돼. 국소 음색 보정은 청취로 확인한 범위와 엔진이 확인한 보정 대상 대역이 필요해. 엔진은 접합 직후 같은 대역 변화가 이어지는 첫 구간을 청취 범위로 제안해. 근거가 약해지거나 최대 분석 길이에 닿으면 제안 범위를 거기까지로 제한해. 제안은 실제 영향 범위와 별도로 표시하며, 들은 뒤 제안 범위를 사용하거나 시작과 끝을 직접 조정할 수 있어. 보정은 따로 선택해야 적용돼. 피치와 크로마는 현재 엔진에서 측정 불가로 표시하고, 참조 스펙트럼을 넣는 Residual EQ는 엔진 API에서 사용할 수 있어.

분석 섹션은 제목을 눌러 접거나 펼 수 있어. 종합 판정의 근거에서 연결된 섹션으로 이동할 수 있고, 주의가 필요한 섹션은 별표로 표시해. 음량 및 피크 섹션은 −0.1 dBFS 이상으로 이어진 구간과 WAV 형식의 같은 풀스케일 샘플이 3개 이상 이어진 구간을 따로 세며, 풀스케일 반복의 예시를 청취할 수 있어.

## 공개 API

```js
import {
  decodeWav, analyze, assessFeasibility, proposeMastering, renderMastering,
  createComparisonAudio,
} from "./src/index.js";

const controller = new AbortController();
const input = await decodeWav(file);
const before = await analyze(input, { includeTransitions: false });
const policy = { sourceType: "suno_original", targetLufs: -14, truePeakCeilingDbtp: -1 };
const assessment = assessFeasibility(before, policy);
const proposal = await proposeMastering(input, before, assessment, policy);

// 예시. 실제 호출에서는 사용자가 확인한 제안 ID를 넘긴다.
const selections = proposal.operations.some(op => op.id === "normalize") ? ["normalize"] : [];
const result = await renderMastering(input, before, assessment, proposal, selections, {
  outputOptions: { bitDepth: 24 },
  executionOptions: { signal: controller.signal, onProgress: console.log },
});

// result.wav.blob, result.json, result.log를 사용할 수 있다.
if (result.wav) {
  const ab = createComparisonAudio(input, result.audio, before, result.report.after);
  console.log(ab.loudnessMatchedDifference);
}
```

- `validatePlan(proposal, selections)`으로 계획을 검증하고 `applyMastering(audio, plan)`으로 PCM만 처리할 수도 있어. 선택 목록은 ID, 또는 `{ id, strength, range }` 객체의 배열이야. 빈 배열은 무보정이고, `"defaults"`를 명시하면 권장 기본 선택을 적용해.
- `runMastering(audio, options)`은 분석부터 검증까지 한 번에 실행해. 기존 분석으로 선택을 다시 적용하려면 `renderMastering`을 써.
- `createEngineWorker().run(type, payload, options, { signal, onProgress })`의 `type`은 `analyze`, `propose`, `render`, `master`를 지원해. `analyze`와 `master`의 payload는 WAV 또는 PCM이야. `propose`에는 `{audio, before}`, `render`에는 `{audio, before, assessment, proposal, selections}`를 넘겨. 파일이나 PCM을 복제해 전달하므로 호출 측 버퍼는 계속 쓸 수 있어. Worker 하나에는 한 번에 하나의 요청을 보내고 작업이 끝나면 `close()`로 정리해.
- `createAudio(sampleRate, channels)`는 길이가 같은 `Float32Array` 또는 `Float64Array`의 모노/스테레오 PCM을 받는 생성 함수야. 반환된 버퍼는 불변의 입력으로 취급해. PCM 지문은 분석과 계획을 같은 소스에 연결하는 식별값이야.

## 데이터 및 처리 계약

- 분석 보고서에는 `schemaVersion`, `engineVersion`, `algorithmVersion`, `settings`가 있어. 시간은 원본 기준 초, 내부 범위는 시작 포함, 끝 제외 샘플 인덱스로 반올림해. 검출 구간과 영향 구간을 별개로 보존하고 확정할 수 없는 영향 구간에는 `null`을 넣어.
- 제안 항목은 `id`, `type`, `findingIds`, `range`, 강도, 근거, 한계, 선택 기본값을 포함해. 실제 적용 내역은 요청 범위와 적용 범위, 램프 길이, 적용된 수치 또는 건너뛴 이유를 기록해. 레벨러 곡선은 한 벌만 들고 있으며, 적용 내역의 `gainCurveKey`가 선택한 곡선을 가리켜.
- 깨끗한 음원은 빈 계획으로 끝날 수 있어. Suno 원본은 -14 LUFS를 제안하고 다른 음원 유형은 목표가 없을 때 현재 음량을 우선해. 기본 True Peak 상한은 -1 dBTP야. 피크 여유가 부족하면 목표 미달을 허용해. 리미터가 필요하면 `allowLimiting: true`와 리미터 항목 선택이 모두 필요해.
- 국소 EQ는 검출된 대역과 남아 있는 에너지를 확인한 후 제안해. `policyOptions.repairRanges[eventId]`에서 청취로 확인한 적용 구간을 받기 전에는 선택할 수 없어. 지역 필터는 앞부분을 읽어서 상태를 초기화하고 범위 안에서만 램프로 섞어. 레벨러도 선택 구간 안에서만 램프를 적용해.
- `policyOptions.eqGains`로 4대역 수동 벨 보정값을 줄 수 있어. `referenceSpectrum`에는 이 엔진으로 만든 분석의 `spectrum.referenceGrid`를 넣어 Residual EQ를 제안할 수 있어. 프리셋 음원이나 내장 장르 모델은 사용하지 않아.
- WAV 입력은 RIFF PCM16/24/32와 IEEE float32 모노 또는 스테레오야. 샘플레이트, 프레임 수, 채널 순서를 유지해. PCM16/24와 float32는 Float32Array로 정확히 읽고 PCM32 정수는 Float64Array를 써. PCM24가 기본 출력이야. 정수는 디더 없이 반올림하고 범위를 벗어나면 기본값에서 오류를 내. `clipping: "clamp"`를 명시하면 잘린 샘플 수를 보고해. float32는 유한한 범위 밖 진폭도 저장할 수 있어.
- 최종 검증은 인코딩한 WAV를 실제로 다시 디코딩해서 실행해. `failed`이면 반환 PCM은 원본이고 내보낼 WAV는 `null`이야. A/B는 더 큰 버퍼를 낮춰 음량을 맞추고, 차분은 원본에서 보정본을 뺀 `A − B`야. 비교용 게인은 저장된 WAV에 적용되지 않아.

## 측정 정의

| 지표 | 계산 |
|---|---|
| Integrated LUFS | K-weighting, 400 ms 창/100 ms 홉, −70 LUFS 절대 및 −10 LU 상대 게이트. 400 ms 미만은 측정 불가. |
| LRA | 3초 Short-term, 1초 홉, −70 LUFS 절대 및 −20 LU 상대 게이트를 지난 값의 95–10백분위 차이. |
| Sample/True Peak | 원본 진폭 최대와 별개로 Kaiser β=5 polyphase FIR의 4배 오버샘플 피크를 계산해. 96 kHz 이상은 2배. 공인 벡터 인증은 하지 않았어. |
| RMS, Crest, DR, PLR | 채널 DC를 제거한 RMS, 활성 채널별 Peak/RMS의 평균, bh의 3초 DR 방식, True Peak와 Integrated LUFS 차이. |
| 스펙트럼 | 20 Hz–Nyquist 또는 20 kHz 범위의 채널 평균 선형 전력. 기본 4대역과 bh 경계 7대역을 반환해. 밀도 dB는 유효 bin당 전체 평균을 기준으로 해. 중심, 폭, 롤오프, 평탄성은 이 STFT 전력 기준이라 bh의 라이브러리 기본 특징량과 정의가 달라. |
| 스테레오와 모노 | 전체 Pearson, 50 ms 블록 Pearson, 채널 RMS 정규화 M/S 폭, 좌우 전력비, 합산 모노 대 채널 평균 전력, 대역별 교차 전력 기반 상관도. |
| 저역 의존도 | 합산 모노 STFT에서 120 Hz 미만 전력 비중. bh와 FFT와 홉이 달라 경계 bin에서 차이가 있어. |
| 불연속 | 최신 Python 검사기의 0.4/0.8초 비교 및 MAD 후보 탐색과 별도로 바로 전후 0.5초의 스펙트럼 단차에 0–10점을 매겨. 5 이상을 높은 후보로 표시해. 편곡 의도나 소실된 악기를 판정하지 않아. |

표준 근거는 [ITU-R BS.1770](https://www.itu.int/rec/R-REC-BS.1770)과 [EBU Tech 3342](https://tech.ebu.ch/publications/tech3342)야. 피치와 크로마는 `unavailable`로 반환해. 잡음 점수는 음악 성분에서 오탐이 생길 수 있어. Micro-burst는 EMS 점수에 더해 앞뒤 구간보다 빠른 파형 변화가 얼마나 두드러지는지 확인해. 타격음 보호를 켠 약한 보정이 가능한 채널만 검토 목록에 넣고, 전체 검출 개수는 보고서에 남겨. 점수는 잡음일 확률과 다르며 Micro-burst와 고역 질감 완화는 기본 미선택이야. 클릭은 높은 신뢰도의 짧은 후보에만 기본 선택을 표시해. 전체보다 긴 파일은 STFT 프레임 예산을 넘으면 명확한 오류를 반환해. 분석은 Worker에서 실행하는 편이 좋아.

## 개발 검증

```sh
deno test --no-config --no-lock tests/deno.test.js
deno run --allow-read tests/recordings.js "<Meereslied.wav과 Nachhall.wav가 있는 폴더>"
python tools/dev-server.py
```

로컬 서버를 연 뒤 [엔진 검증 화면](http://127.0.0.1:8080/tests/browser.html)에서 Worker 포함 테스트를 실행할 수 있어. UI 통합 검증은 Python의 `websocket-client`, Chrome, 참조 WAV 두 개가 필요해.

```sh
python tests/ui/smoke.py --chrome "<Chrome 실행 파일>" --samples "<Meereslied.wav와 Nachhall.wav 폴더>" --mode dev
python tests/ui/smoke.py --chrome "<Chrome 실행 파일>" --samples "<Nachhall.wav 폴더>" --codec-ffmpeg "<테스트용 FFmpeg 실행 파일>"
python tests/ui/smoke.py --chrome "<Chrome 실행 파일>" --samples "<Meereslied.wav와 Nachhall.wav 폴더>" --mode file
python tests/ui/smoke.py --chrome "<Chrome 실행 파일>" --samples "<Meereslied.wav와 Nachhall.wav 폴더>" --mode pages --quick
```

`dev`는 모듈 기반 UI의 WAV와 공개 엔진 API의 직접 실행 결과를 비교해. `file`은 네트워크를 끈 Chrome 세션에서 배포 HTML을 직접 열어 확인하고, `pages`는 GitHub Pages 프로젝트처럼 URL 하위 경로에서 같은 HTML을 제공해.

### 검증 결과

| 실행 환경 | 결과 |
|---|---|
| 엔진 회귀 테스트 | 20개 통과 |
| Chrome 개발 화면 | 실제 음원 두 개를 분석했어. Meereslied의 게인 보정 내역, 검증값, WAV SHA-256이 공개 엔진 API의 직접 실행과 일치했어. |
| Chrome 오프라인 HTML | 분석 취소, 재시도, WAV 출력 및 형식 변경, A/B와 차분 재생, JSON과 LOG 다운로드를 확인했어. 무음 WAV를 끌어 놓아 무보정으로 내보내는 검사도 통과했어. |
| Pages 방식의 하위 경로 | 로컬 서버의 프로젝트 하위 경로에서 배포 HTML로 Meereslied의 분석부터 저장까지 확인했어. |

Meereslied는 3:56.696에서 높은 음색 변화 후보가 하나 검출됐어. 최종 게인만 +2.002 dB 적용한 뒤 통합 음량은 −16.002 LUFS에서 −14.000 LUFS가 됐어. Nachhall은 −15.790 LUFS였고 높은 음색 변화 후보는 없었어.

UI는 엔진의 판정, 제안, 계획 검증을 사용해. 출력 비트 심도를 바꿀 때는 마지막으로 처리한 PCM을 `verifyMasterExport`로 재인코딩하고 다시 검증해. A/B 음량 보정은 `comparisonGains`, 차분은 `createComparisonAudio`의 값을 사용해.

소스 이식 근거와 라이선스는 [REUSE.md](REUSE.md) 및 `vendor/*-LICENSE`에 있어.
