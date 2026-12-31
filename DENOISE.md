# 실험용 고역 잡음 완화

[사용자 가이드](README.md) / [일반 CLI 옵션](CLI.md)

`deno task master --denoise`는 추정한 잡음 성분을 줄이는 기존 알고리즘을 강도별로 비교하는 실험용 명령이야. 웹에서 들었던 다이내믹 EQ, 위너 필터, 주파수별 차감, 일반 EQ를 적용하려면 [고역 질감 완화](CLI.md#보정-옵션)의 `--texture`를 사용해.

## 비교하기

```powershell
deno task master --denoise weak "곡.flac"
deno task master --denoise all --out-dir "비교" "앨범"
deno task master --denoise medium --compare matched --range 65:75 --json "곡.wav"
```

| 값 | 실행 |
|---|---|
| `weak` | 약 |
| `medium` | 중 |
| `strong` | 강 |
| `all` | 같은 원본으로 약, 중, 강을 각각 실행 |

각 강도는 곡 전체를 처리해. 구간을 지정하면 그 구간의 비교 WAV를 따로 받아. 원본 옆이나 `--out-dir`에 `곡.denoise-weak.sugar-master.wav`와 `곡.denoise-weak.sugar-master.result.log` 같은 이름으로 저장해. 처리를 지원하지 않거나 실제 적용된 보정이 없으면 WAV를 만들지 않아.

음원 유형과 관계없이 세 강도를 비교할 수 있어. 목표 음량 조정과 다른 보정은 생략해. 프리셋, 리미터, EQ 등 일반 보정 옵션은 같이 쓸 수 없어. 저장 및 비교 옵션은 사용할 수 있어.

## 결과 읽기

터미널에 표시하는 평균과 최대 감쇠량은 처리 마스크에 적용된 값이야. 잡음만 얼마나 줄었는지는 이 수치로 알 수 없어. 차분에는 악기와 보컬도 들릴 수 있어. 심벌, 치찰음, 잔향이 지나치게 약해지는지 원본과 보정본을 같은 음량으로 비교해 봐.
