# 저역 에너지 조사

[인터랙티브 보고서 열기](https://anemochore.github.io/sugar-master/research/bass/report.html) | [측정 방법과 60% 기준](../../BASS_EQ.md)

개인 소장 음원 13,318개 중 분석에 사용한 파일은 12,955개야. 장르별 폴더에서 모은 기준 표본 11,593개와 레이블별 폴더에서 모은 추가 표본 1,362개를 구분했어. 보고서는 내려받아서 인터넷 연결 없이 열어도 돼.

## 공개 데이터

모든 CSV는 UTF-8이야. 파일별 측정값, 음원, 경로, 아티스트, 앨범과 레이블 이름은 제외했어.

| 파일 | 내용 |
|---|---|
| [audit.csv](audit.csv) | 표본 수, 제외 사유와 메타데이터 결측 건수 |
| [descriptive.csv](descriptive.csv) | 지표별 평균, 표준편차, 분위수와 이상치 수 |
| [groups.csv](groups.csv) | 장르와 시대별 분포, 파일별 및 폴더별 동일 가중 초과율 |
| [correlations.csv](correlations.csv) | 저역 비중과 다른 지표의 피어슨 및 스피어만 상관계수 |
| [overlap.csv](overlap.csv) | 저역 비중 60% 초과 여부와 좁은 대역 돌출의 교차 집계 |
| [decade_genre.csv](decade_genre.csv) | 소장판 발매 시대와 장르별 교차 집계 |
| [within_genre.csv](within_genre.csv) | 1990년대와 2010년대의 장르별 평균 변화 |
| [sensitivity.csv](sensitivity.csv) | 시대별 최소 폴더 수와 장르 가중 방식에 따른 차이 |

장르는 소장자의 분류를 따랐어. 초판은 최초 발매 시기, 음원 발매는 소장한 판본의 발매 시기야. 한 앨범의 여러 트랙이 포함돼 있어. 폴더 수가 적은 그룹은 특정 음반의 영향을 크게 받을 수 있어. 이 자료만으로 시대별 마스터링 관행이나 보정 효과를 단정하기는 어려워.
