import { LOCAL_EQ_MAX_GAIN_DB, LOCAL_EQ_MIN_DBFS, STEP_MIN_CHANGE_DB } from "../analyzers/discontinuity.js";
import { advice } from "./ko.js";

export function sectionHelp(
  { THRESHOLDS, EQ_PEAK_REVIEW, BASS_REVIEW_GAIN_DB, TONE_REVIEW_SCORE, signed },
) {
  const dropRule = "음색 변화가 " + THRESHOLDS.severeDiscontinuity +
    "점 이상이고 대역별 감소량의 중앙값이 " + (STEP_MIN_CHANGE_DB + LOCAL_EQ_MAX_GAIN_DB) +
    " dB 이상이며 국소 EQ 대상이 감소한 범위의 절반 미만(옥타브 기준)이면 원본 수정을 권장해. 의도한 변화인지 들어 봐.";
  const sectionSources = {
    "frequency": [
      "Bounce House의 7대역 경계와 EMS의 FFT를 써서 대역별 에너지를 계산해.",
      "4대역 보기에서는 채널별 에너지를 평균해. 저역 비중은 가청 대역(20 Hz~최대 20 kHz) 전체에서 20~250 Hz가 차지하는 비율이야.",
      "저역 EQ 제안은 좌우를 모노로 합친 뒤 전체 에너지에서 120 Hz 미만이 차지하는 비율을 봐. 이 비율이 " +
      (THRESHOLDS.bassListeningReviewRatio * 100) +
      "%를 넘으면 저역 EQ −" + Math.abs(BASS_REVIEW_GAIN_DB) +
      " dB를 비교 청취용으로 제안해. 기준 표본 11,593개 중 8.71%가 이 비율을 넘었어. 장르와 편곡에 따라 어울리는 저역의 양은 달라. 힙합이나 댄스 음악처럼 묵직한 저음이 곡의 매력이라면 원본을 유지해도 돼.",
      "중저역부터 고역까지는 " + EQ_PEAK_REVIEW.windowSec +
      "초씩 비교해. 소리가 있는 구간이 " + EQ_PEAK_REVIEW.minimumWindows +
      "개 이상이고 그중 " + (EQ_PEAK_REVIEW.minimumWindowShare * 100) +
      "% 이상에서 같은 좁은 대역이 양옆보다 " +
      EQ_PEAK_REVIEW.minimumProminenceDb +
      " dB 이상 두드러지면, 중심 주파수에 " +
      signed(EQ_PEAK_REVIEW.suggestedGainDb, "dB") +
      " 컷을 비교 청취용으로 제안해. 4대역 보기에서 ±2 dB 수동 EQ도 쓸 수 있어.",
    ].join("\n\n"),
    "noise": [
      "클릭음: EMS의 클릭음 검출과 파형 복원을 사용해. 신뢰도 0.80 이상만 검토해. 앞뒤 샘플을 직선으로 이었을 때 최대 오차가 16비트 PCM 한 단계(약 −90.3 dBFS) 이하면 제외해. 48 kHz 기준 16샘플 이하이고 검출 한도에 도달하지 않은 후보만 자동 선택해. 선택한 채널의 짧은 파형을 주변 샘플로 이어 줘.",
      "마이크로 버스트: 검사를 통과한 채널 중 EMS 점수가 가장 높은 채널에서 점수 0.90 이상, 검출 길이 12 ms 이상, 3.5 kHz 이상 고역 에너지 −30 dBFS 이상을 모두 만족해야 표시해. 앞뒤 12 ms와 비교해 빠른 파형 변화의 에너지와 비중이 각각 12 dB와 6 dB 이상 커져야 해. 점수가 0.95 이상이면 각각 6 dB와 4 dB를 적용해. Sugar Master는 샘플 간 변화량을 직전 두 변화량으로 예측해. 에너지의 65% 이상을 설명할 수 있으면 짧게 울리는 악기 소리일 수 있어 제외해. EMS의 타격음 보호를 통과해도 하이햇과 비슷한 잡음은 구분하기 어려우니 들어 봐. 최종 후보의 저장 한도는 곡 길이 1분당 400개로 계산해. 후보 사이가 4초 이내이고 첫 후보부터 10초 이내면 함께 들을 수 있어. 보정은 선택한 후보에만 적용돼.",
      advice.sunoRemaster,
    ].join("\n\n"),
    "persistent": [
      "기본은 미적용이야. 종합 판정에는 영향이 없어. 방식을 바꾸며 같은 부분을 들으려면 청취 구간을 고정해. 적용하면 전곡을 처리해.",
      "다이내믹 EQ는 6–12 kHz가 중역과 앞뒤 1초에 비해 두드러질 때 최대 2.69 dB 줄여. 1 dB 이상 줄어드는 시간이 전체의 10% 이상이고 가장 강한 6초 평균이 1 dB 이상일 때만 청취를 권장해.",
      "일반 EQ는 고정된 감쇠량을 써. 위너 필터와 주파수별 차감은 6초 단위로 잡음 바닥을 추정해 최대 3 dB까지 줄여. 두 방식은 줄어드는 고역 에너지가 가장 큰 구간을 보여 줘.",
      "네 방식은 전곡 고역 에너지 감소량을 비슷하게 맞춰. 상한과 음원 특성에 따라 차이가 남을 수 있어. 평균과 최대는 EQ 중심부 또는 주파수별 처리의 프레임별 고역 감쇠량을 기준으로 해.",
    ].join("\n\n"),
    "subsonic": [
      "초저역 필터는 20 Hz 미만 레벨이 −42 dBFS를 넘고, 20–60 Hz 레벨보다 " +
      Math.abs(THRESHOLDS.subsonicToBassDb) +
      " dB 낮은 값도 넘을 때 제안해.",
      "선택하면 곡 전체에 EMS의 하이패스 필터를 적용해. 차단 주파수는 약 20 Hz부터 시작하고, 초저역이 상대적으로 강할수록 높아져. 강도별 최대값은 약 25 Hz / 중 27.5 Hz / 강 30 Hz야.",
    ].join("\n\n"),
    "leveler": [
      "미리보기: EMS의 게인 곡선에서 입력 레벨이 −48 dB 이상이고 조절량이 0.5 dB 이상인 지점을 같은 방향끼리 묶어. 약 0.25초 이상인 구간을 세고, 1~3단계에서 약부터 강까지의 곡선을 볼 수 있어.",
      "보정 후보: 안정적인 앞뒤 0.75초 구간의 레벨 차이가 2 dB 이하이고, 가운데가 양쪽보다 모두 3 dB 이상 높거나 낮으면 후보야. 큰 음색 변화와 겹치는 구간은 국소 음색 변화 섹션에서 확인할 수 있어.",
      "보정: 3단계 구간과 적용 가능한 곡선이 겹치면, 선택한 구간의 돌출은 낮추고 꺼진 곳은 올릴 수 있어. 리마스터하지 않은 Suno 곡은 약과 중, 나머지 유형은 약까지 적용할 수 있어. 실제 강도는 후보에서 따로 골라.",
    ].join("\n\n"),
    "local-tone": [
      "구간 변화 점수: 음량, 주파수 분포, 스테레오 특성이 이 곡에서 얼마나 이례적으로 변했는지 나타내. 만점이 없고 같은 곡 안에서 비교해.",
      "음색 변화 점수: 다른 대역의 소리가 유지되면서 넓은 대역이 갑자기 커지거나 작아질수록 높아져. 10점 만점에 " +
        TONE_REVIEW_SCORE + "점 이상은 우선 검토, " + THRESHOLDS.severeDiscontinuity +
        "점 이상은 국소 EQ로 얼마나 보완할 수 있는지 확인해.",
      dropRule,
      "참고 구간: 음색 변화 점수가 0점보다 높고 " + TONE_REVIEW_SCORE +
        "점 미만인 구간 중 이 곡에서 변화가 두드러진 곳을 보여 줘.",
      "원곡에서 음색 변화가 검출된 시점 직후의 대역 레벨이 " + String(LOCAL_EQ_MIN_DBFS).replace("-", "−") + " dBFS를 초과하면 선택한 구간의 음색 차이를 국소 EQ로 줄일 수 있어. 게인 한도는 강도 옆 안내에서 확인할 수 있어.",
    ].join("\n\n"),
    "dynamics": [
      "DR은 Bounce House의 3초 구간 측정 방식을 참고했어. 피크와 RMS 차이(크레스트 팩터)는 일반적인 신호 레벨 대비 피크의 크기야.",
      "리마스터하지 않은 Suno 곡에서 DR이 12 dB를 넘고 PLR도 16 dB를 넘으면 EMS 계산을 사용하는 컴프레서로 큰 피크를 줄일 수 있어. 원본 수정 권장 판정이면 원본 확인이 우선이야.",
      "DR이 " + THRESHOLDS.heavyCompressionDr +
      " dB 미만이고 PLR도 7 dB 미만이면 이미 다이내믹스가 작다고 판단해.",
    ].join("\n\n"),
    "stereo": [
      "Bounce House의 상관도, 스테레오 폭, 모노 합산 손실 정의를 참고했어. 20–200 Hz를 모노로 합칠 때 " +
      Math.abs(THRESHOLDS.stereoBassLossDb) +
      " dB 이상 줄어들면 150 Hz 아래의 좌우 차이를 줄이는 저역 모노 보정을 제안해.",
      "스테레오 폭은 0.80~1.20배로 직접 조절할 수 있어. 1.00은 원본 폭이야.",
    ].join("\n\n"),
    "loudness": [
      "곡 전체 게인: ITU-R BS.1770 음량과 Bounce House 방식을 참고한 True Peak를 측정해. 목표 LUFS에 맞추거나 True Peak가 상한을 넘을 때 줄일 수 있어. 예상 게인 변화가 0.1 dB 이상이면 제안하고, 피크 상한 안에서 가능한 만큼만 조절해.",
      "리미터: 리미팅 제안 허용은 후보를 확인하는 옵션이야. 리미터를 따로 선택해야 적용돼. 적용 가능한 게인이 목표에 필요한 값보다 0.1 dB 넘게 부족하면 최대 1 dB의 피크 감쇠를 제안해. 원본 수정 권장이나 다이내믹스 제한 판정이 있으면 그쪽 확인이 우선이야.",
      "클리핑: 풀스케일에 붙어 평평해진 구간이 " +
      THRESHOLDS.clipRunSevereMs + " ms 이상이거나 곡 전체에 " +
      THRESHOLDS.repeatedClipEvents +
      "개 이상이면 원본 수정을 권장해. 게인으로 이미 잘린 파형을 복원할 수 없어.",
    ].join("\n\n"),
    extra:
      "주파수 특성, 대역별 스테레오, 시간대별 다이내믹스와 무음, DC, 클리핑의 세부 측정값을 확인하는 곳이야. 실제 보정 제안과 적용 설정은 각 번호의 섹션에 있어.",
  };
  const localEqStrengthHelp = [
    "접합부 전후의 대역 레벨 차이에서 전체 음량 변화를 빼고, 남은 차이의 25%를 반대 방향으로 보정해.",
    "EQ 게인 한도: 약 ±1.0 dB / 중 ±1.5 dB / 강 ±2.0 dB. 예를 들어 계산값이 +0.7 dB면 약과 중 모두 +0.7 dB를 적용해. 강도를 바꿔도 보정 구간과 EQ 중심 주파수는 그대로야.",
    "벨 EQ의 필터 계수 계산은 EMS에서 가져왔어. 보정 대역 선택, 게인 제한, 보정 구간 양끝의 부드러운 전환은 Sugar Master에서 정해.",
  ].join("\n\n");
  const assessmentDescriptions = {
    source_revision_recommended: "풀스케일에 붙어 평평해진 구간이 하나라도 " +
      THRESHOLDS.clipRunSevereMs +
      " ms 이상이거나, 길이와 관계없이 곡 전체에 " +
      THRESHOLDS.repeatedClipEvents +
      "개 이상이면 떠. " + dropRule,
    limited_improvement: "더 짧고 적은 풀스케일 클리핑이 있거나, DR이 " +
      THRESHOLDS.heavyCompressionDr +
      " dB 미만이고 PLR도 7 dB 미만이면 떠. 20–200 Hz 모노 합산 손실이 " +
      Math.abs(THRESHOLDS.stereoBassLossDb) +
      " dB 이상이거나, 높은 이상치로 분류된 국소 음색 변화의 점수가 " +
      THRESHOLDS.severeDiscontinuity +
      "점 이상이고 원본 수정 권장 조건에 해당하지 않을 때도 떠.",
    mastering_recommended:
      "검출 후보 한도에 도달하지 않았고 신뢰도 0.80 이상, 길이 48 kHz 기준 16샘플 이하인 클릭이 있으면 떠. 20 Hz 미만 레벨이 −42 dBFS와 20–60 Hz 레벨보다 " +
      Math.abs(THRESHOLDS.subsonicToBassDb) +
      " dB 낮은 값 둘 다를 넘으면 떠. 마이크로 버스트만으로는 이 판정이 나오지 않아. " + advice.sunoRemaster,
    good:
      "위 조건이 모두 해당되지 않으면 떠. 저역 컷 청취 제안이나 마이크로 버스트처럼 듣고 확인할 후보는 있을 수 있어.",
  };
  return { sectionSources, assessmentDescriptions, localEqStrengthHelp };
}
