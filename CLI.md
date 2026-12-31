# Sugar Master CLI

[사용자 가이드](README.md) / [실험용 고역 잡음 완화](DENOISE.md)

[Deno](https://deno.com/)를 설치한 뒤 `deno.json`이 있는 폴더에서 실행해. 경로에 공백이 있다면 큰따옴표로 감싸. 명령 뒤에 파일, 폴더, 파일명 패턴을 여러 개 지정할 수 있어.

```powershell
deno task analyze --json -s mastered "앨범"
deno task master -s suno_original --target -14 --true-peak -1 --limiter auto "곡.wav"
deno task master --preset "앨범.json" --out-dir "결과" "앨범"
```

`analyze`는 원본 분석과 보정 제안을 저장해. `master`는 분석 후 선택한 보정을 실행하고 출력 음원을 다시 검사해. 검증에 실패하거나 적용된 보정이 없으면 WAV 없이 로그를 남겨. 첫 실행은 `analyze --json`으로 설정과 후보를 먼저 확인하는 게 좋아.

## 웹에서 받은 JSON 사용하기

1. 웹에서 음원 유형, 보정 설정, 적용할 항목, 출력 형식을 골라.
2. **원본 분석** 보고서를 JSON으로 받아. 실행을 마쳤다면 **마스터링 결과** JSON도 쓸 수 있어.
3. 원본 음원과 JSON을 함께 지정해. 보고서에는 원본 오디오가 들어 있지 않아.

```powershell
deno task master --preset "곡.sugar-master.analysis.json" "곡.wav"
deno task master --preset "곡.sugar-master.result.json" --bit-depth 16 "곡.wav"
```

- 분석 JSON의 `masteringSettings`에는 다운로드 시점의 설정과 선택한 ID, 강도가 들어 있어. 선택이 비어 있으면 그대로 유지해. 보정이 필요하면 웹에서 다시 선택하거나 `--apply`로 지정해.
- 결과 JSON에서는 실행 당시의 계획과 출력 형식을 읽어. 출력만 기록한 `.output.json`에는 원본 정보가 없어서 사용할 수 없어.
- 이전 분석 JSON에 체크 상태가 없으면 보고서에 들어 있는 기본 선택을 사용해. 음원 유형 선택 전의 보고서라면 `-s`로 유형을 지정할 수 있어.
- 원본의 PCM 지문을 대조하고 현재 엔진으로 다시 분석해. 보고서에 기록된 필터 계수나 검출 데이터를 직접 실행하지 않아. 엔진이 달라져 저장된 ID나 적용 범위를 찾을 수 없으면 새 분석 결과를 확인해.

## 여러 곡에 공통 설정 적용하기

다음 내용을 UTF-8로 `앨범.json`에 저장해. 이 예시는 각 곡에 저역 EQ와 위너 필터를 적용하고 목표 음량을 조정해. 리미터는 엔진이 제안할 때만 적용해. 곡별로 처리하므로 트랙 사이의 의도적인 음량 차이를 유지하려면 `targetLufs`를 `null`로 바꿔.

```json
{
  "policy": {
    "sourceType": "mastered",
    "targetLufs": -14,
    "truePeakCeilingDbtp": -1,
    "textureMethod": "wiener",
    "eqGains": { "bass": -0.5 },
    "stereoWidthScale": 1
  },
  "limiter": "auto",
  "bitDepth": 24,
  "defaults": true,
  "skip": ["declick"]
}
```

```powershell
deno task analyze --preset "앨범.json" --json --out-dir "검토" "앨범"
deno task master --preset "앨범.json" --out-dir "결과" "앨범"
```

일반 설정 파일에는 개별 곡의 지문이 없어. 여러 곡에 사용할 때는 개별 ID나 초 단위 범위를 넣지 마. 같은 설정은 명령줄 값을 우선해. EQ는 대역별로 덮어써. `apply`는 선택 항목을 더하고 `skip`은 마지막에 제외해.

## 보정 옵션

다음 옵션은 두 명령에서 모두 쓸 수 있어. `analyze`에서는 보정할 설정을 확인하고 `master`에서 음원에 적용해.

| 옵션 | 값과 동작 |
|---|---|
| `-s`, `--source-type` | `suno_original`, `mastered`, `unknown`(기본). 모든 입력에 같은 유형을 사용해. |
| `--target` | −40~−6 LUFS 또는 `keep`. 생략하면 Suno 원곡은 −14 LUFS, 나머지는 원본 음량 유지. |
| `--true-peak` | −12~0 dBTP. 기본 −1. 목표에 도달하기 어려우면 피크 상한을 우선해. |
| `--limiter` | `off`(기본), `suggest`(제안만), `auto`(엔진이 제안하면 선택). 최대 감쇠 1 dB. |
| `--texture` | `dynamic` 다이내믹 EQ, `wiener` 위너 필터, `subtract` 주파수별 차감, `static` 일반 EQ. 지정하면 적용해. |
| `--eq` | `bass=-1`, `lowMid=0.5`, `highMid=-0.5`, `high=1` 등 대역별 ±2 dB 이내. 대역마다 반복할 수 있어. |
| `--width` | 스테레오 폭 배율 0.8~1.2. 1은 원본 폭. |
| `--preset` | UTF-8 JSON 설정 파일 또는 같은 원본의 Sugar Master 보고서. |
| `--no-defaults` | 기본 선택과 보고서의 체크 목록을 비우고 지정한 보정만 선택해. |
| `--apply` | 보정 유형 또는 ID. 강도는 `microburst:weak`처럼 붙여. 여러 항목은 쉼표로 구분하거나 옵션을 반복해. |
| `--skip` | 유형 또는 ID를 선택에서 제외해. |
| `--bit-depth` | 16(PCM16), 24(기본 PCM24), 32(Float32). |
| `--json` | LOG와 함께 JSON 저장. |
| `--out-dir` | 저장 폴더. 없으면 만들고 생략하면 원본 옆에 저장해. |
| `-h`, `--help` | 도움말을 출력해. |
| `--` | 이후 인수를 경로로 읽어. 예를 들어 `deno task analyze -- "-demo.wav"`처럼 써. |

### 리미터를 켰는데 WAV가 없을 때

`--limiter auto`는 목표 음량을 보장하지 않아. 게인만으로 목표에 도달할 수 있으면 리미터가 필요 없고, 원본 수정이 필요하거나 다이내믹이 이미 제한된 음원에는 제안을 보류할 수 있어.

결과 로그의 **음량 및 피크 검증**에서 **상한 초과**가 보이면 리미터가 최대 1 dB를 줄여도 샘플 사이의 피크가 남은 경우일 수 있어. 이때는 WAV를 저장하지 않아. 상한은 그대로 두고 `--target -12`에서 `--target -12.5`처럼 목표를 낮추거나 `--limiter off`로 게인만 조정해 다시 확인해.

### 대역, 곡선과 원본 구간 확인하기

```powershell
deno task analyze --bands seven --curve medium --listen 65:75 "곡.wav"
```

- `--bands four`(기본) 또는 `seven`으로 대역 수를 고르고, `detail`로 주파수별 측정값을 추가해. 수동 EQ는 항상 네 대역으로 설정해.
- `--curve weak|medium|strong`은 레벨러의 단계별 예상 구간과 게인 곡선을 로그에 표시해. 실제 레벨러 적용 강도는 `--apply leveler:weak`처럼 따로 골라.
- `analyze --listen 시작초:끝초`는 원본의 해당 구간을 Float32 WAV로 따로 저장해. 외부 플레이어로 들어 봐. 마스터링 전후 비교는 `master --compare`를 사용해.

### 개별 항목과 국소 보정

```powershell
deno task master --no-defaults --apply microburst:weak --compare matched "곡.wav"
deno task master --no-defaults --apply click-1,burst-3:weak "곡.wav"
deno task master --eq bass=-1 --eq high=0.5 --width 0.95 "곡.wav"
```

`proposal.operations`에서 `id`, `type`, `allowedStrengths`, `range`를 확인해. 강도는 허용된 `weak`, `medium`, `strong` 중에서 고르고 생략하면 권장 강도를 써. `--apply`에 유형을 넣으면 해당 곡에서 제안된 그 유형의 후보를 모두 선택해. 예시 ID는 실제 분석된 ID로 바꿔.

| 유형 | 항목 |
|---|---|
| `declick`, `microburst` | 클릭음 제거, 마이크로 버스트 |
| `leveler`, `local_spectral_correction` | 레벨러, 국소 음색 보정 |
| `equalizer`, `subsonic` | 대역 EQ, 서브소닉 필터 |
| `compressor`, `bass_mono` | 컴프레서, 저역 모노 |
| `stereo_width`, `dynamic_eq` | 폭 조절, 고역 질감 완화 |
| `normalize`, `limiter` | 최종 게인, 리미터 |

특정 곡의 국소 음색 변화는 확인한 구간을 `policy.repairRanges`에 넣어. 키는 `before.discontinuities`의 이벤트 ID야. `selections`를 지정하면 그 배열을 정확한 선택 목록으로 사용해. 이때 EQ와 고역 질감 등도 적용할 항목의 ID를 목록에 넣어야 해. 레벨러와 국소 음색 보정만 허용 범위 안에서 `range`를 더 좁힐 수 있어.

```json
{
  "policy": {
    "sourceType": "mastered",
    "repairRanges": {
      "discontinuity-1": { "startSec": 236.696, "endSec": 238.846 }
    }
  },
  "selections": [
    { "id": "local-eq-discontinuity-1", "strength": "weak" }
  ]
}
```

### 출력과 비교 청취

```powershell
deno task master --no-defaults --texture subtract --compare matched --range 65:75 --output-report --json "곡.wav"
```

- `--output-report`는 통합 결과 외에 출력 음원만의 분석 보고서도 저장해.
- `--compare raw`는 원본(A), 보정본(B), 차분(A−B)을 Float32 WAV로 저장해. `matched`는 두 곡의 통합 음량을 측정할 수 있으면 더 큰 쪽을 낮춘 다음 비교해. 차분은 재생기 음량 제한 없이 저장되므로 낮은 음량에서 들어 봐.
- `--range 시작초:끝초`는 비교 파일에만 적용해. 생략하면 곡 전체를 저장해. 마스터 WAV는 항상 전체 길이야.
- 파일명은 `곡.matched-A.sugar-master.wav`, `곡.matched-B.sugar-master.wav`, `곡.matched-A-B.sugar-master.wav`처럼 만들어. 실제 보정이 적용되고 검증을 통과한 WAV가 있어야 비교 파일도 생겨.
