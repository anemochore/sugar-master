export const types = {
  declick: "클릭음 제거",
  microburst: "마이크로 버스트",
  dynamic_eq: "고역 질감 완화",
  spectral_denoise: "고역 잡음성 성분 완화 (experimental)",
  equalizer: "밴드 EQ",
  residual_eq: "잔차 EQ",
  subsonic: "초저역 필터",
  leveler: "레벨러",
  compressor: "컴프레서",
  bass_mono: "저역 모노",
  stereo_width: "스테레오 폭 조절",
  normalize: "최종 게인",
  limiter: "리미터",
  local_spectral_correction: "국소 음색 보정",
};
export const strengths = { weak: "약", medium: "중", strong: "강" };
export const judgments = {
  good: "양호",
  mastering_recommended: "마스터링 권장",
  limited_improvement: "제한적 개선 가능",
  source_revision_recommended: "원본 수정 권장",
  pass: "검증 통과",
  review: "검토 필요",
  failed: "검증 실패",
  met: "목표 도달",
  belowTarget: "목표 미달",
  aboveTarget: "목표 초과",
  unset: "목표 없음",
  unavailable: "측정 불가",
  unchanged: "유지",
  changed: "변화",
  improved: "개선",
  worsened: "악화",
  withinCeiling: "상한 이내",
  aboveCeiling: "상한 초과",
  noSignal: "신호 없음",
};
export const labels = {
  integratedLufs: ["통합 음량", "LUFS"],
  truePeakDbtp: ["True Peak", "dBTP"],
  samplePeakDbfs: ["Sample Peak", "dBFS"],
  rmsDbfs: ["RMS", "dBFS"],
  loudnessRangeLu: ["LRA", "LU"],
  crestFactorDb: ["피크와 RMS 차이", "dB"],
  plrDb: ["PLR", "dB"],
  dr: ["DR", "dB"],
  clipEvents: ["−0.1 dBFS 근접 구간", "개"],
  hardClipEvents: ["풀스케일 반복 구간", "개"],
  longestHardClipRun: ["최장 풀스케일 반복", "샘플"],
  longestClipRun: ["최장 근접 구간", "샘플"],
  dcOffsetDbfs: ["DC 오프셋", "dBFS"],
  width: ["스테레오 폭", ""],
  correlation: ["상관도", ""],
  balanceDb: ["좌우 밸런스", "dB"],
  monoLossDb: ["모노 손실", "dB"],
};
export const names = {
  bass: "저역",
  lowMid: "중저역",
  highMid: "중고역",
  high: "고역",
  sub_bass: "초저역",
  low_mid: "중저역",
  mid: "중역",
  upper_mid: "중고역",
  presence: "프레즌스",
  brilliance: "초고역",
};
const clickNoise = "클릭음";
export const sectionTitles = {
  frequency: "주파수 밸런스",
  noise: "순간 잡음 검사(" + [clickNoise, types.microburst].join(", ") + ")",
  leveler: "국소 레벨 변동",
  persistent: types.dynamic_eq,
  "local-tone": "국소 음색 변화",
  subsonic: "서브소닉",
  dynamics: "다이내믹",
  stereo: "스테레오",
  loudness: "음량 및 피크",
  extra: "추가 분석",
};
export const noiseFindingLabels = {
  impulse: [clickNoise, "구간"],
  microburst: [types.microburst, "건"],
};
export const findingSeverity = {
  minor: "청취 확인",
  moderate: "주의",
  severe: "심각",
};
export const reportLabels = {
  before: "원본 분석",
  master: "마스터링 통합",
  after: "출력 분석",
};
export const stageNames = {
  analysis: "분석 시작",
  waveform: "파형 측정",
  stereo: "스테레오 측정",
  clicks: "클릭음 검사",
  microbursts: "마이크로 버스트 검사",
  dynamicEq: "고역 질감 분석 및 처리",
  spectralNoise: "고역 잡음성 성분 검사",
  gainCurve: "레벨러 적용",
  denoiseAnalysis: "잡음 프로필 검사",
  denoiseRender: "잡음 완화",
  decode: "음원 읽기",
  loadFlac: "FLAC 디코더 불러오는 중",
  loadWavPack: "WavPack 디코더 불러오는 중",
  loudness: "음량 측정",
  truePeak: "True Peak 측정",
  spectrum: "스펙트럼 분석",
  discontinuity: "음색 변화 검사",
  noise: "잡음 검사",
  envelope: "레벨러 분석",
  processing: "보정 적용",
  gain: "최종 게인 적용",
  filters: "필터 적용",
  compressor: "컴프레서 적용",
  stereoProcessing: "스테레오 보정 적용",
  encoding: "WAV 인코딩",
  reanalysis: "출력 재분석",
  verification: "출력 검증",
  limiter: "피크 제어",
};
export const sources = {
  suno_original: "Suno에서 만들었고 리마스터하지 않은 곡",
  mastered: "이미 마스터링 또는 리마스터링을 거친 곡 (Suno에서 Remaster를 실행한 곡도 포함)",
  unknown: "유형을 모르겠어",
};

export const usage = [
  "사용법",
  '  deno task analyze [옵션] <파일, 폴더 또는 패턴> [...]',
  '  deno task master [옵션] <입력> [...]',
  "  --preset <설정 또는 웹 보고서.json>  --json  --out-dir <폴더>",
  "  --target <LUFS|keep>  --true-peak <dBTP>  --limiter off|suggest|auto",
  "  --eq bass=-1  (bass, lowMid, highMid, high)  --width 0.8~1.2",
  "  --texture dynamic|wiener|subtract|static  --bit-depth 16|24|32",
  "  --apply <유형 또는 ID[:강도]>  --skip <유형 또는 ID>  --no-defaults",
  "  --bands four|seven|detail  --curve weak|medium|strong  analyze --listen 시작초:끝초",
  "  master 전용  --output-report  --compare raw|matched  --range 시작초:끝초",
  "  옵션이 없으면 기본 선택만 적용해. JSON 예시는 CLI.md에서 확인해.",
  "  실험용 --denoise weak|medium|strong|all 옵션은 고역 잡음성 성분 완화만 적용해. 자세한 내용은 DENOISE.md에 있어.",
  "  all은 원본에서 약, 중, 강을 각각 비교해. 원본과 기존 결과를 덮어쓰지 않아.",
  "  -s, --source-type <유형>  모든 입력 파일에 적용해. 기본값은 unknown이야.",
  ...Object.entries(sources).map(([value, label]) =>
    "    " + value.padEnd(16) + label
  ),
  "WAV, FLAC, 무손실 WV를 지원해. 폴더를 지정하면 바로 아래 파일만 분석해. 파일명에 *와 ?를 쓸 수 있어.",
].join("\n");

export const cli = {
  invalidDenoise: "--denoise에는 weak, medium, strong, all 중 하나만 지정해.",
  invalidDirectory: "--out-dir 뒤에 저장 폴더를 한 번만 지정해.",
  masterMode: (s) => s ? "고역 잡음성 성분 완화만 적용 (experimental) / " + strengths[s] : "기본 선택으로 마스터링",
  selectedMode: n => "마스터링 / 선택한 보정 " + n + "개",
  noDefaults: "선택된 보정이 없어. WAV는 저장하지 않았어.",
  unavailable: "이 음원은 고역 잡음성 성분 완화를 지원하지 않아. WAV는 저장하지 않았어.",
  bypassed: "적용된 보정이 없어. WAV는 저장하지 않았어.",
  verificationFailed: "처리 또는 검증에 실패해서 WAV를 저장하지 않았어.",
  wavSaved: (path) => "WAV 저장 " + path,
  comparison: (path) => "고역 완화 강도별 비교 / " + path,
  reduction: (s, settings) => strengths[s] + " / 처리 마스크 평균 감쇠 " +
    settings.averageReductionDb.toFixed(3) + " dB / 최대 " + settings.maximumReductionDb.toFixed(3) +
    " dB / 활성 프레임 " + settings.activeFramePercent.toFixed(1) + "%",
  missingSource: "--source-type 뒤에 음원 유형을 지정해.",
  duplicateSource: "한 번에 음원 유형을 하나만 지정해.",
  invalidSource: (value) => "지원하지 않는 음원 유형이야. 입력값은 " + value,
  invalidOption: (value) => "지원하지 않는 옵션이야. 입력값은 " + value,
  missingInput: "분석할 파일, 폴더 또는 파일 패턴을 지정해.",
  invalidPattern: "와일드카드는 파일명에서 쓸 수 있어.",
  noMatch: "해당하는 WAV, FLAC, WV 파일이 없어.",
  unsupportedAudio: "WAV, FLAC, 무손실 WavPack(.wv) 파일을 지정해.",
  invalidAudio: "음원 데이터가 손상됐거나 끝까지 읽을 수 없어.",
  channels: "모노 또는 스테레오 음원만 지원해.",
  hybrid: "손실 또는 하이브리드 WavPack은 지원하지 않아. 단독 무손실 WV 파일을 지정해.",
  dsd: "DSD WavPack은 지원하지 않아. PCM으로 저장한 무손실 WV 파일을 지정해.",
  analyzing: (path) => "분석 중 " + path,
  input: (path, sourceType) =>
    "입력 파일: " + path + "\n음원 유형: " + sourceType + " / " +
    sources[sourceType],
  saved: (path) => "보고서 저장 " + path,
};
export const toneAdvice = [
  "이 시점 전후로 음색 차이가 커. 원본을 들어 보고 변화가 이어지는 구간을 확인해.",
  "끊긴 악기 소리는 EQ로 되살릴 수 없어.",
];
export const advice = {
  sunoRemaster: "Suno에서 리마스터하면 마이크로 버스트 검토 후보가 줄어들 수 있어. Natural, Boost, Clarity 모두에서 감소하는 경향을 확인했어. 고역을 살리고 싶다면 Clarity를 먼저 추천해. 같은 프로필에서도 결과가 달라질 수 있으니 원곡과 비교해 들어 봐. 클릭음에 대한 효과는 아직 확인하지 못했어.",
  printed_clipping:
    "풀스케일에 붙어 평평해진 구간이 검출됐어. 게인을 낮춰도 이미 잘린 파형은 복원되지 않아.",
  near_full_scale:
    "풀스케일에 가까운 연속 피크가 있어. 같은 최대값이 반복되는 구간은 검출되지 않았어.",
  spectral_discontinuity: toneAdvice.join(" "),
  sourceDrop: (lo, hi, drop, share, limit) =>
    lo + "–" + hi + " Hz에서 대역별 레벨이 중앙값 기준 " + drop + " dB 줄었어. " +
    "국소 EQ 대상은 이 범위의 " + share + "%(옥타브 기준)이고 최대 증폭은 " + limit + " dB라 원래 음색을 되찾기 어려워. " +
    "직접 들어 보고 의도한 변화가 아니라면 원본을 수정해.",
  impulse: "짧게 튀는 파형이 있어. 딱 하는 잡음인지 악기 타격음인지 들어 봐.",
  microburst:
    "음악적 타격음이나 발음도 검출될 수 있어. 실제로 잡음이 들리는 후보만 보정해.",
  level_variation:
    "앞뒤 구간에 비해 음량이 잠깐 튀거나 꺼졌어. 의도적인 강약인지 들어 봐.",
  subsonic_energy:
    "20 Hz 아래 에너지가 비교적 커. 초저역 필터로 줄였을 때 필요한 저음도 약해지는지 들어 봐.",
  bass_mono_loss:
    "좌우를 모노로 합치면 20–200 Hz의 저음이 크게 줄어들어. 저역 모노 보정 전후를 비교해 봐.",
  restricted_dynamics:
    "큰 소리와 평균 음량의 차이가 작아. 추가 압축을 피하는 게 좋아.",
};
export const bassReview = (gain, share, threshold) =>
  "저역 컷 청취 제안 " + gain + " / 모노 전체 에너지 중 120 Hz 미만 비중 " + share +
  " (" + threshold + " 초과 시 보정을 제안함) / 저역을 줄였을 때 다른 악기가 더 잘 들리는지, 킥과 베이스의 힘은 유지되는지 비교해 봐.";
export const peakReview = (frequency, gain, difference, matching, total) =>
  "청취 제안 " + frequency + " / " + gain + " / 양옆보다 평균 " + difference +
  " 높음 (" + matching + " / " + total + "구간)";
export const textureMethods = {
  dynamic: "다이내믹 EQ", wiener: "위너 필터", subtract: "주파수별 차감", static: "일반 EQ",
};
export const dynamicEqText = {
  band: value => "6–12 kHz 전곡 에너지 예상 감소량 " + value,
  method: "보정 방식",
  preference: "네 가지 방식에 정해진 우열은 없어. 곡과 취향에 따라 편하게 들리는 방식을 골라 봐.",
  test: "Nachhall 고역 질감 A/B 테스트 (새 창)",
  pin: "현재 청취 구간 고정",
  listen: range => "비교 청취 구간 " + range,
  description: {
    dynamic: "앞뒤보다 고역이 두드러질 때만 줄여.",
    wiener: "시간에 따라 부드럽게 추정한 신호와 잡음의 비율로 주파수별 감쇠량을 정해.",
    subtract: "주파수마다 추정한 잡음 에너지를 빼. 잔향이 거칠게 들릴 수 있어.",
    static: "곡 전체에 같은 EQ를 적용해. 밝기와 잔향도 함께 줄어들 수 있어.",
  },
  recommended: "청취 권장",
  optional: "선택 사항",
  unavailable: "고역 질감 분석 결과가 없어.",
  lowSampleRate: "샘플레이트가 24 kHz 미만이라 고역 질감을 분석할 수 없어.",
  disabled: "고역 질감 분석을 실행하지 않았어.",
  inactive: "고역이 두드러져 감쇠할 구간이 없어.",
  guidance: "치찰음이나 고역이 거슬리면 비교해 봐. 심벌과 잔향도 부드러워질 수 있어.",
  reduction: (mean, peak) => "예상 감쇠량 / 전곡 평균 " + mean + " / 최대 " + peak,
  activity: (percent, seconds) => "1 dB 이상 감쇠 예상 시간 " + seconds + " (곡 전체의 " + percent + ")",
  best: (range, mean) => "대표 구간 " + range + " / 평균 감쇠 " + mean,
};

export const noiseText = {
  channels: ["왼쪽 채널", "오른쪽 채널"],
  mono: "모노",
  confidenceLabel: (value) => "신뢰도 " + value,
  burstBand: (duration, level) => "검출 길이 " + duration + " / 3.5 kHz 이상 고역 " + level,
  predictable: (value) => "변화량 예측 비율 " + value,
  emsScore: (value) => "EMS 점수 " + value,
  rise: (value) => "앞뒤보다 빠른 성분 " + value,
};
export const changeTypes = {
  spectral_drop: "대역 에너지 감소",
  spectral_rise: "대역 에너지 증가",
  spectral_shape: "주파수 밸런스 변화",
  level: "음량 변화",
  width: labels.width[0],
  balanceDb: labels.balanceDb[0],
  correlation: labels.correlation[0],
  corroborated: "두 분석 창에서 확인",
  singleScale: "한 분석 창에서 확인",
};
export const boundary = {
  scan_limit: "분석한 범위의 끝",
  track_end: "음원의 끝에 근접",
  insufficient_signal: "끝 이후 신호가 약해",
  contrast_not_confirmed: "끝 이후 같은 대역 변화가 확인되지 않아",
};
export const issues = {
  TIMELINE_OR_FORMAT_CHANGED_SAMPLERATE: "출력 샘플레이트가 원본과 달라.",
  TIMELINE_OR_FORMAT_CHANGED_CHANNELS: "출력 채널 수가 원본과 달라.",
  TIMELINE_OR_FORMAT_CHANGED_SAMPLECOUNTPERCHANNEL: "출력 길이가 원본과 달라.",
  NEW_CLIPPING: "출력에서 클리핑 구간이 늘었거나 길어졌어.",
  NEW_NEAR_FULL_SCALE_RUNS: "출력에서 −0.1 dBFS 근접 구간이 늘었거나 길어졌어.",
  TRUE_PEAK_CEILING_EXCEEDED: "출력 True Peak가 설정한 상한을 넘었어.",
  SAFE_GAIN_LIMITED_TARGET:
    "게인 조절 한도 때문에 목표 음량에 도달하지 못했어.",
  NEW_LOCAL_CHANGE: "출력에서 새로운 국소 음색 변화가 검출됐어.",
  MONO_TRANSLATION_WORSENED: "출력에서 모노 손실이 커졌어.",
  OPERATION_BYPASSED: "선택한 보정 중 건너뛴 항목이 있어.",
  RENDER_OR_EXPORT_FAILED: "보정 또는 WAV 출력에 실패했어.",
  MASTERING_HISTORY_UNKNOWN: "마스터링 이력 미확인",
};
export const skipped = {
  "sample-rate-below-spectral-minimum":
    "샘플레이트가 낮아 고역 잡음성 성분을 측정할 수 없어.",
  NO_SAFE_EQ_RESPONSE: "보정할 수 있는 EQ 변화량 없음",
  CHANNEL_UNAVAILABLE: "해당 채널 없음",
  NO_SAFE_BURST_REPAIR: "안전하게 줄일 수 있는 구간 없음",
  MUSICAL_PROTECTION: "음악 성분 보호",
  NO_AUDIBLE_REDUCTION: "감쇠량이 너무 작음",
  STEREO_REQUIRED: "스테레오 음원 필요",
  SILENT_AUDIO: "신호 없음",
  ALREADY_AT_TARGET: "게인 변경 불필요",
  PEAK_ALREADY_WITHIN_CEILING: "이미 피크 상한 이내",
  NO_CHANGE: "변화 없음",
  "insufficient-context": "앞뒤 샘플 부족",
  "local-peak-overshoot": "보정 후 피크가 너무 커짐",
  "boundary-not-improved": "구간 경계에서 파형이 더 매끄러워지지 않음",
  "excessive-difference-energy": "원본과의 차이가 너무 큼",
  "musical-transient-duration": "타격음 길이 보호",
  "musical-transient-energy": "타격음 에너지 보호",
  "no-residual-excess": "줄일 잡음이 부족함",
  "insufficient-estimation-confidence": "잡음 바닥 추정 신뢰도 부족",
  "artifact-score-below-threshold": "잡음 점수가 기준 미만",
  "inadequate-broadband-residual-power": "잔류 성분 기준을 충족한 구간 부족",
  "insufficient-audio-length": "파일이 너무 짧아 고역 잡음성 성분을 측정할 수 없어.",
  "no-valid-analysis-band": "이 음원에서 검사할 수 있는 주파수 대역이 없어.",
};
export const reasons = {
  ISOLATED_IMPULSE: "짧게 튀는 파형",
  LOCAL_HIGH_FREQUENCY_RESIDUAL: "앞뒤보다 고역이 잠깐 튀는 구간",
  SPECTRAL_BALANCE_CHANGE: sectionTitles["local-tone"],
  EXPLICIT_RANGE: "선택한 보정 범위",
  RESIDUAL_ENERGY_AVAILABLE: "원곡에서 음색 변화가 검출된 시점 직후의 대역 레벨이 국소 EQ 보정 기준을 충족해.",
  AFFECTED_RANGE_OR_RESIDUAL_UNCONFIRMED: "보정 범위 또는 보정할 대역 미확인",
  LOCAL_LEVEL_EXCURSION: sectionTitles.leveler,
  EXCESS_SUBSONIC_ENERGY: "20 Hz 아래 에너지가 큼",
  MEASURED_MONO_LOSS: "저역 모노 손실",
  USER_EQ_REQUEST: "직접 입력한 EQ",
  PERSISTENT_NEIGHBOR_BAND_PROMINENCE: "주변 대역보다 꾸준히 두드러짐",
  ELEVATED_LOW_END_REVIEW: "저역 컷 청취 제안",
  USER_REFERENCE_LOCAL_PEAKS: "기준 스펙트럼보다 두드러진 대역",
  USER_STEREO_REQUEST: "직접 지정한 폭 배율",
  HIGH_CREST_AND_PLR_REVIEW: "DR과 PLR이 모두 높음",
  USER_TARGET: "직접 지정한 음량 설정",
  SUNO_ORIGINAL_SUGGESTION: "Suno 원곡 권장 목표 −14 LUFS",
  PRESERVE_CURRENT_LOUDNESS: "원본 음량 유지 / True Peak 상한 준수",
  PEAK_LIMITS_GAIN: "True Peak 상한에 맞춰 게인 제한",
  EXPLICIT_LIMITING_ALLOWED: "리미팅 제안 허용",
};
export const text = {
  unknown: "미확인",
  noRange: "범위 미확인",
  full: "곡 전체",
  none: "없음",
  assessment: "종합 판정",
  labeled: (label, value) => label + ": " + value,
  basis: (n) =>
    n ? "판정 근거 " + n + "개" : "종합 판정에 영향을 준 문제는 검출되지 않았어.",
  version: (engine, algorithm) =>
    "Sugar Master " + engine + " / 분석 " + algorithm,
  audio: (rate, channels, duration) =>
    rate + " Hz / " + channels + "채널 / " + duration,
  proposals: (n) => "보정 제안 " + n + "개",
  selected: "선택됨",
  unselected: "미선택",
  defaultSelection: "기본 선택",
  listen: "청취 후 확인",
  apply: "적용",
  strength: "강도",
  recommended: "권장 강도",
  reviewCount: (n, groups) => "청취 권장 " + groups + "구간 (검토 후보 " + n + "개)",
  burstDetails: (n, selected) => "개별 후보 " + n + "개" + (selected == null ? "" : " 중 " + selected + "개 선택"),
  burstListen: "구간 청취",
  correctionCount: (n) => "보정 후보 " + n + "개",
  candidates: (n) => n ? n + "개 후보" : "탐지된 후보가 없어.",
  verified: "음량 및 피크 검증",
  detailSpectrum: "상세 주파수별 에너지",
  curveGain: "게인 곡선 (상대)",
  curveScale: "곡선 표시 범위",
  curvePreview: (strength, count) => "레벨러 미리보기 / " + strength + " / " + count + "구간",
  levelHistory: "음량 흐름 (상대)",
  masteringResult: "마스터링 결과",
  applied: "실제 적용 범위",
  noVerification: "검증 결과가 없어.",
  pending: "보정 및 출력 검증은 아직 실행하지 않았어.",
  noTarget: "목표 미설정",
  target: "목표",
  ceiling: "상한",
  peakCeiling: "True Peak 상한",
  gain: "적용 게인",
  eq: "EQ 중심 주파수",
  cutoff: "차단 주파수",
  peakReduction: "최대 피크 감쇠",
  reduction: "최대 감쇠",
  average: "평균 감쇠",
  boost: "최대 증가",
  width: "폭 배율",
  localEqEvidence: (at, threshold) =>
    "원곡에서 음색 변화가 검출된 " + at + " 직후에 다음 대역이 국소 EQ 적용을 위한 레벨 기준(" + threshold + " 초과)을 충족해.",
  localEqBand: (low, high, level) => low + "–" + high + " Hz 대역: " + level,
  estimated: (gain, lufs) => "예상 게인 " + gain + " / 예상 " + lufs,
  levelContrast: (amount, louder) =>
    "앞뒤보다 " + amount + (louder ? " 이상 큼" : " 이상 작음"),
  sub: "초저역 (20 Hz 미만)",
  subReference: "비교 대역 (20–60 Hz)",
  band: "주파수 대역",
  energy: "에너지 / 가청 대역 내 비중 (채널별 에너지 평균)",
  detected: "검출 시점",
  detectionRange: "검출 창",
  affected: "영향 범위",
  suggestion: "청취 구간 제안",
  reviewChanges: (n, threshold) => "음색 변화 " + threshold + "점 이상: 우선 검토 " + n + "건",
  referenceChanges: (n, threshold) => "음색 변화 0점 초과 " + threshold + "점 미만: 참고 구간 " + n + "건",
  transitionScore: (value) => "구간 변화 점수 " + value + "점",
  score: (value, max) => "음색 변화 점수 " + value + "점 (" + max + "점 만점)",
  change: (before, after) =>
    "음색 변화 점수 (10점 만점): 원본 " + before + "점 / " +
    (after == null
      ? "출력의 같은 시점에 검토 기준을 넘는 변화 없음"
      : "출력 " + after + "점"),
  skipped: (reason) => "건너뜀 (" + reason + ")",
  wav: (depth, encoding, dither, clipped) =>
    "WAV " + depth + "비트 " + encoding + " / 디더 " + dither + " / 클리핑 " +
    clipped + "샘플",
  appliedHeaders: ["보정", "실제 적용 범위", "적용 내용"],
  verifyHeaders: ["측정값", "설정", "출력 실측", "판정"],
  proposalHeaders: ["보정", "범위", "상태", "보정 근거와 설정"],
  comparison: "곡 전체 전후 측정값",
  comparisonHeaders: ["측정값", "원본", "출력", "변화", "판정"],
  sourceSetting: (source) => "음원 유형: " + source,
  source: "음원 유형",
  goal: "기본 목표 음량",
  keep: "원본 유지",
};
