# Sugar Master 엔진

Suno 등에서 만든 WAV를 브라우저 안에서 분석하고, 제안한 보정 중 선택한 항목만 적용하는 ES Modules 엔진이야. 제품 UI는 별도 명세의 범위야. 개발용 브라우저 검증 페이지는 `tests/browser.html`에 있어.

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

- 분석 보고서에는 `schemaVersion`, `engineVersion`, `algorithmVersion`, `settings`가 있어. 시간은 원본 기준 초, 내부 범위는 시작 포함·끝 제외 샘플 인덱스로 반올림해. 검출 구간과 영향 구간을 별개로 보존하고 확정할 수 없는 영향 구간에는 `null`을 넣어.
- 제안 항목은 `id`, `type`, `findingIds`, `range`, 강도, 근거, 한계, 선택 기본값을 포함해. 실제 적용 내역은 요청 범위와 적용 범위, 램프 길이, 적용된 수치 또는 건너뛴 이유를 기록해. 레벨러 곡선은 한 벌만 들고 있으며, 적용 내역의 `gainCurveKey`가 선택한 곡선을 가리켜.
- 깨끗한 음원은 빈 계획으로 끝날 수 있어. Suno 원본은 -14 LUFS를 제안하고 다른 음원 유형은 목표가 없을 때 현재 음량을 우선해. 기본 True Peak 상한은 -1 dBTP야. 피크 여유가 부족하면 목표 미달을 허용해. 리미터가 필요하면 `allowLimiting: true`와 리미터 항목 선택이 모두 필요해.
- 국소 EQ는 검출된 대역과 남아 있는 에너지를 확인한 후 제안해. `policyOptions.repairRanges[eventId]`에서 청취로 확인한 적용 구간을 받기 전에는 선택할 수 없어. 지역 필터는 앞부분을 읽어서 상태를 초기화하고 범위 안에서만 램프로 섞어. 레벨러도 선택 구간 안에서만 램프를 적용해.
- `policyOptions.eqGains`로 4대역 수동 벨 보정값을 줄 수 있어. `referenceSpectrum`에는 이 엔진으로 만든 분석의 `spectrum.referenceGrid`를 넣어 Residual EQ를 제안할 수 있어. 프리셋 음원이나 내장 장르 모델은 사용하지 않아.
- WAV 입력은 RIFF PCM16/24/32와 IEEE float32 모노·스테레오야. 샘플레이트, 프레임 수, 채널 순서를 유지해. PCM16/24와 float32는 Float32Array로 정확히 읽고 PCM32 정수는 Float64Array를 써. PCM24가 기본 출력이야. 정수는 디더 없이 반올림하고 범위를 벗어나면 기본값에서 오류를 내. `clipping: "clamp"`를 명시하면 잘린 샘플 수를 보고해. float32는 유한한 범위 밖 진폭도 저장할 수 있어.
- 최종 검증은 인코딩한 WAV를 실제로 다시 디코딩해서 실행해. `failed`이면 반환 PCM은 원본이고 내보낼 WAV는 `null`이야. A/B는 더 큰 버퍼를 낮춰 음량을 맞추고, 차분은 `B − A`야. 비교용 게인은 저장된 WAV에 적용되지 않아.

## 측정 정의

| 지표 | 계산 |
|---|---|
| Integrated LUFS | K-weighting, 400 ms 창/100 ms 홉, −70 LUFS 절대 및 −10 LU 상대 게이트. 400 ms 미만은 측정 불가. |
| LRA | 3초 Short-term, 1초 홉, −70 LUFS 절대 및 −20 LU 상대 게이트를 지난 값의 95–10백분위 차이. |
| Sample/True Peak | 원본 진폭 최대와 별개로 Kaiser β=5 polyphase FIR의 4배 오버샘플 피크를 계산해. 96 kHz 이상은 2배. 공인 벡터 인증은 하지 않았어. |
| RMS·Crest·DR·PLR | 채널 DC를 제거한 RMS, 활성 채널별 Peak/RMS의 평균, bh의 3초 DR 방식, True Peak와 Integrated LUFS 차이. |
| 스펙트럼 | 20 Hz–Nyquist 또는 20 kHz 범위의 채널 평균 선형 전력. 기본 4대역과 bh 경계 7대역을 반환해. 밀도 dB는 유효 bin당 전체 평균을 기준으로 해. 중심·폭·롤오프·평탄성은 이 STFT 전력 기준이라 bh의 라이브러리 기본 특징량과 정의가 달라. |
| 스테레오와 모노 | 전체 Pearson, 50 ms 블록 Pearson, 채널 RMS 정규화 M/S 폭, 좌우 전력비, 합산 모노 대 채널 평균 전력, 대역별 교차 전력 기반 상관도. |
| 저역 의존도 | 합산 모노 STFT에서 120 Hz 미만 전력 비중. bh와 FFT·홉이 달라 경계 bin에서 차이가 있어. |
| 불연속 | 최신 Python 검사기의 0.4/0.8초 비교 및 MAD 후보 탐색과 별도로 바로 전후 0.5초의 스펙트럼 단차에 0–10점을 매겨. 5 이상을 높은 후보로 표시해. 편곡 의도나 소실된 악기를 판정하지 않아. |

표준 근거는 [ITU-R BS.1770](https://www.itu.int/rec/R-REC-BS.1770)과 [EBU Tech 3342](https://tech.ebu.ch/publications/tech3342)야. 피치·크로마는 `unavailable`로 반환해. 잡음 점수는 음악 성분에서 오탐이 생길 수 있어. Micro-burst와 지속 잡음은 기본 미선택이고, 클릭도 높은 신뢰도의 짧은 후보에만 기본 선택을 표시해. 전체보다 긴 파일은 STFT 프레임 예산을 넘으면 명확한 오류를 반환해. 분석은 Worker에서 실행하는 편이 좋아.

## 개발 검증

```sh
deno test --no-config --no-lock tests/deno.test.js
deno run --allow-read tests/recordings.js "<Meereslied.wav과 Nachhall.wav가 있는 폴더>"
python -m http.server 8080 --bind 127.0.0.1
```

로컬 서버를 연 뒤 `http://127.0.0.1:8080/tests/browser.html`에서 Worker 포함 테스트를 실행할 수 있어. Chromium 자동 검증은 Python의 `websocket-client`가 설치된 개발 환경에서 `python tests/browser_smoke.py --chrome "<Chrome 실행 파일>" --fixture "<Meereslied.wav>"`로 실행해. Python, Deno, 정적 서버는 검증에만 필요해. 엔진에는 CDN 의존성이나 네트워크 호출이 없고, `file://` 단일 파일 배포는 이후 번들링 단계야.

소스 이식 근거와 라이선스는 [REUSE.md](REUSE.md) 및 `vendor/*-LICENSE`에 있어.
