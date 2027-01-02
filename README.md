# Sugar Master

[브라우저에서 바로 열기](https://anemochore.github.io/sugar-master/) | [고역 질감 A/B 테스트](https://anemochore.github.io/sugar-master/listen/) | [CLI 사용법](#cli) | [저장 파일](#저장-파일)

곡의 음량과 피크, 주파수 균형, 순간 잡음, 구간별 음색 변화를 검사하고 원하는 보정만 골라 WAV로 저장할 수 있어. 음원은 기기 안에서 처리해. 한 곡을 들어 보며 조절할 때는 웹을, 여러 곡의 분석 로그를 한꺼번에 만들 때는 CLI를 써 봐.

## 웹에서 시작하기

1. **음원을 열어.** 파일을 선택하거나 끌어 놓으면 바로 분석해. 음원 유형을 고르기 전에도 종합 판정과 측정값을 볼 수 있어.
2. **음원 유형을 골라.** 측정값을 다시 계산하지 않고 해당 유형의 보정 제안과 기본 설정을 보여 줘.
3. **보정할 부분을 들어 봐.** 종합 판정의 근거를 누르면 해당 섹션으로 이동해. 별표가 붙은 섹션부터 확인하고, 제목 옆 정보 아이콘에서 판단 기준을 읽어 봐.
4. **원하는 보정만 선택해.** 구간별 후보는 재생기 마커나 청취 버튼으로 확인할 수 있어. 국소 음색 보정은 제안 구간을 듣고 그대로 쓰거나 시작과 끝을 직접 정한 뒤 적용을 선택해.
5. **마스터링 실행**을 누르고 결과 로그를 확인해. 원본(A)과 보정본(B)을 비교한 뒤 WAV를 저장해. 설정을 바꾸면 이전 결과로 표시되므로 새 설정으로 다시 실행해.

설치 없이 로컬에서 쓰려면 [저장소 ZIP](https://github.com/anemochore/sugar-master/archive/refs/heads/main.zip)을 풀고 최상위 `index.html`을 열어. 서버나 빌드가 필요 없어. `src/ui/index.html`은 개발용이야.

### 지원하는 음원

| 입력 | 지원 범위 |
|---|---|
| WAV | RIFF PCM 16/24/32비트, Float32. 웹에서 오프라인으로 열 수 있어. |
| FLAC | 무손실 PCM |
| WavPack (`.wv`) | 무손실 PCM. 손실, 하이브리드, WVC 보정 파일, DSD는 지원하지 않아. |

웹과 CLI 모두 모노와 스테레오를 지원해. 5.1채널 음원은 먼저 스테레오로 다운믹스해. FLAC과 WV는 WAV로 변환하거나 FFmpeg를 설치할 필요가 없어.

- 웹에서는 FLAC이나 WV를 열 때 해당 디코더만 jsDelivr에서 받아. 음원은 업로드하지 않아. 로컬 HTML도 이때는 인터넷 연결이 필요할 수 있어.
- CLI에서는 처음 사용하는 형식의 디코더를 Deno가 npm에서 받아 캐시해.

### 음원 유형과 목표 음량

| 웹에서 고를 유형 | CLI 값 | 기본 목표 음량 |
|---|---|---|
| Suno에서 만들고 리마스터하지 않은 곡 | `suno_original` | −14 LUFS |
| 이미 마스터링하거나 리마스터한 곡 (Suno Remaster 포함) | `mastered` | 원본 음량 유지 |
| 유형을 모르는 곡 | `unknown` (CLI 기본값) | 원본 음량 유지 |

웹의 **유형별 기본값**은 음원 유형에 따라 바뀌어. **원본 음량 유지**를 직접 선택하면 음원 유형을 바꿔도 특정 LUFS를 목표로 삼지 않아. 다른 보정이나 피크 제어로 실제 출력 음량은 달라질 수 있어.

기본 True Peak 상한은 −1 dBTP야. 피크 여유가 부족하면 목표 음량에 못 미칠 수 있어. 웹에서 리미팅 제안을 허용해도 실제 적용하려면 제안된 리미터를 따로 선택해야 해.

폴더를 처리해도 각 곡을 독립적으로 분석해. 앨범의 곡 사이 음량 차이를 유지하려면 일괄 마스터링 전에 분석 로그를 살펴보고, 곡 순서대로 들어 보며 목표를 정해.

### 청취와 보정

- **저역 EQ**는 모노로 합친 전체 에너지 중 120 Hz 미만의 비중이 60%를 넘을 때 −1 dB를 제안해. 자동으로 적용하지 않아. 원본과 비교해서 킥이나 베이스가 너무 약해지면 원본을 유지해. [저역 EQ 제안 기준과 측정 근거](BASS_EQ.md) | [저역 통계 보고서](https://anemochore.github.io/sugar-master/research/bass/report.html) | [집계 CSV](research/bass/)

- **마이크로 버스트**는 청취 후보야. 기존 타격음 보호와 주변 구간 검사를 통과한 채널 중 점수가 가장 높은 채널에서 EMS 점수 0.90 이상, 검출 길이 12 ms 이상, 3.5 kHz 이상 고역 에너지 −30 dBFS 이상을 모두 만족하면 표시해. 점수는 잡음일 확률이 아니야. 가까운 후보는 묶어서 듣고 보정은 개별로 선택할 수 있어.
- **고역 질감 완화**는 기본으로 꺼져 있어. 다이내믹 EQ, 위너 필터, 주파수별 차감, 일반 EQ 중에서 골라. ‘현재 청취 구간 고정’을 켜면 같은 구간에서 각 방식을 비교할 수 있어. [Nachhall 블라인드 테스트](https://anemochore.github.io/sugar-master/listen/)에서는 두 구간에 걸쳐 12쌍을 비교해. 결과 화면에서 원본과 네 가지 보정본을 같은 위치에서 전환하며 반복해서 듣고, 두 구간의 원본 WAV도 받을 수 있어. 구분하기 어렵다면 ‘비슷해’를 골라.
- **재생기**는 기본 음량 100%로 시작해. A/B 음량 맞춤은 더 큰 쪽을 낮춰서 비교해. 차분(A − B)에는 보정 과정에서 바뀐 악기나 보컬도 들릴 수 있어. 차분 재생의 음량 상한은 35%야. 재생기 설정은 저장할 WAV에 영향을 주지 않아.

## CLI

[Deno](https://deno.com/)를 설치하고 저장소를 내려받은 뒤 `deno.json`이 있는 폴더에서 터미널을 열어. 경로는 실제 음원 위치로 바꿔서 실행해.

### 분석만 하기

```powershell
deno task analyze "곡.wav"
deno task analyze -s mastered "트랙 01.flac" "트랙 02.wv"
deno task analyze --source-type suno_original "D:\Music\내 앨범"
deno task analyze -s mastered "D:\Music\내 앨범\Track ??.flac"
```

분석 결과와 보정 제안을 터미널과 LOG에 함께 기록해. `--json`을 추가하면 나중에 다시 쓸 수 있는 분석 JSON도 저장해. `--out-dir`을 생략하면 원본 옆에 저장해.

### 웹에서 고른 보정으로 마스터링하기

웹에서 음원 유형을 고르고 적용할 항목을 체크한 다음 **원본 분석** JSON을 내려받아. 아직 마스터링을 실행하지 않아도 돼. JSON과 같은 원본 음원을 함께 지정해.

```powershell
deno task master --preset "곡.sugar-master.analysis.json" "곡.wav"
```

이미 마스터링했다면 `.result.json`도 쓸 수 있어. 곡별 보고서는 원본과 일치할 때만 사용해. 여러 곡에 공통 설정을 적용하려면 [앨범용 프리셋 예시](CLI.md#여러-곡에-공통-설정-적용하기)를 참고해.

### 명령줄에서 직접 설정하기

```powershell
deno task master -s suno_original "곡.wav"
deno task master --target -14 --true-peak -1 --limiter auto --json "곡.flac"
deno task master --no-defaults --texture dynamic --compare matched --range 65:75 "곡.wav"
deno task master --preset "album.json" --out-dir "결과" "앨범"
```

옵션을 생략하면 엔진의 기본 선택만 적용해. `--limiter auto`는 엔진이 리미터를 제안할 때만 적용하고, `--limiter suggest`는 제안만 받아. `--range`는 비교 WAV로 꺼낼 구간이야. 실제 보정 범위는 JSON에서 지정해.

[전체 CLI 옵션과 JSON 예시](CLI.md)에서 EQ, 폭 배율, 개별 후보 ID와 강도, 국소 음색 범위, 비교 파일과 출력 설정을 확인할 수 있어. 터미널에서는 `deno task master --help`를 실행해.

### 실험용 고역 잡음 완화

[별도 실험 기능과 강도 비교 방법](DENOISE.md)은 독립 문서에서 다뤄. 웹의 고역 질감 완화 네 가지 방식은 `--texture`로 선택해.

### 여러 파일과 폴더 지정하기

- 파일, 폴더, 패턴을 공백으로 구분해 섞어 쓸 수 있어. 같은 경로가 겹치면 한 번만 처리해.
- 폴더명만 주면 바로 아래의 WAV, FLAC, WV를 읽어. 하위 폴더는 탐색하지 않아.
- 파일명에서 `*`는 0개 이상의 문자, `?`는 한 문자야. 폴더명에는 쓸 수 없어. 경로와 패턴은 큰따옴표로 감싸.
- `master`는 폴더나 패턴을 처리할 때 기존 Sugar Master 출력 WAV를 건너뛰어. `analyze`는 출력 WAV도 분석하므로 원본만 비교하려면 결과 폴더를 따로 두는 게 좋아.
- 한 파일이 실패해도 나머지는 계속 처리해. 종료 코드는 정상 완료 시 `0`, 입력이나 처리 오류 시 `1`, 명령이나 옵션 오류 시 `2`야.

## 저장 파일

원본이 `곡명.flac`이라면 아래 이름으로 저장해. 웹에서는 다운로드할 보고서를 고를 수 있고, CLI에서는 LOG를 자동으로 저장하고 `--json`을 지정하면 JSON도 함께 저장해.

| 내용 | 파일명 예시 | 제공 위치 |
|---|---|---|
| 원본 분석 및 보정 제안 | `곡명.sugar-master.analysis.log` | 웹, CLI |
| 마스터링 전후 비교 및 검증 | `곡명.sugar-master.result.log` | 웹, CLI |
| 출력 음원 분석만 | `곡명.sugar-master.output.log` | 웹, CLI (`--output-report`) |
| 마스터링한 음원 | `곡명.sugar-master.wav` | 웹, CLI |

웹과 CLI 모두 PCM24가 기본이야. PCM16이나 Float32도 지원해. CLI에서 바꾸려면 `--bit-depth 16` 또는 `--bit-depth 32`를 사용해.

CLI는 원본과 기존 결과를 덮어쓰지 않아. 이름이 겹치면 `곡명.sugar-master.analysis.2.log`처럼 번호를 붙여.

**CLI에서 로그만 생겼다면** 기본 선택된 보정이 없었는지, 처리를 건너뛰었는지, 출력 검증에 실패했는지 결과 로그 첫 부분을 확인해.

## 더 알아보기

- [개발 환경, 빌드, 엔진 API와 측정 방식](DEVELOPMENT.md)
- [측정값 검증 기록](VALIDATION.md)
- [소스 출처와 라이선스](REUSE.md)
