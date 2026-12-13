# 참조 소스 및 이식 범위

| 참조 | 확인한 버전 및 파일 | 채택 |
|---|---|---|
| Bounce House | 로컬 `16f17463bfcd45d3bc9f2727031907cc8875559f` 기반 작업 트리. pyproject 패키지 버전 0.2.0. `analyzers/{loudness,spectrum,stereo,translation,qc}.py` | LUFS 대조, Kaiser true peak, 3초 DR, 7대역 경계, Pearson/정규화 M/S 폭, 모노 합산 손실 및 QC 수치 정의. Mix Diagnostics 및 피치 보정 제외. |
| 독립 불연속 분석기 | `suno/audio_discontinuity.py`, `spectral_step` 버전 | 1/3옥타브, 50 ms 홉, 0.4/0.8초 후보, 강건 통계, 전후 0.5초의 직접 스펙트럼 차이. 주파수와 타임스탬프를 미리 지정하지 않는다. |
| Envelope Mastering Suite | 로컬 `ba30cf0473f052f8cea33f5de74409193879534f`, 1.5.2, 단일 `index.html` | FFT, 레벨러 곡선과 보간 정의, soft-knee/자동 스레숄드 계산, 클릭 특징과 Hermite 보호 검사, 버스트 특징, 효율화 EQ 판단. 저작권 및 MIT 고지는 `vendor`에 포함. |

EMS의 오디오 I/O와 전체 파이프라인은 UI 상태, 호환성/대용량 분기, 자동 레벨 보상에 결합돼 있다. 엔진의 WAV I/O, 실행 스케줄러, 국소 램프, 정규화 및 계획 검증은 별도로 구현한다. 추출한 순수 수치 함수와 재작성한 처리 래퍼를 소스 및 테스트에서 구분한다. 장르별 고정 톤 참조 모델, 프리셋 라이브러리, 리버브, 맥시마이저, UI 코드는 가져오지 않는다.

기준과 구현 차이 및 재현 방법은 README 및 검증 결과 파일에 기록한다.
