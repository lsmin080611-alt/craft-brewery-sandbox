# Craft Brewery Sandbox — 코드 아키텍처 & 컨텍스트 지도

> **목적:** 새 대화 시작 시 이 파일 1개만 읽어 환경 제약·파일 구조·`SPEC.md` 목차·핵심 심볼·설계 결정을 파악하는 경량 지도. (**상한: 100줄 / 8KB**)

## 1. 환경 & 핵심 제약
- **런타임 / 플랫폼:** Node 26 + Vite 6 + Vitest / 모바일 가로(Landscape) PWA + GitHub Pages
- **빌드 / 실행 / 검증:** `bash scripts/verify.sh` | `npm.cmd test` | `npm.cmd run build` | `npm.cmd run dev`
- **핵심 제약:** Windows PowerShell에서는 `npm` 대신 `npm.cmd` 사용. `src/sim/`과 `src/data/`는 DOM/Canvas와 100% 분리.

## 2. 디렉터리 & 모듈 구조
- `src/main.ts` — 진입점, `requestAnimationFrame` 루프 및 엔진·렌더러·UI 연결
- `src/data/substances.ts` — 4대 물질 물리 상수(물, 에탄올, 메탄올, 당분·풍미) 및 `FIXED_DT`
- `src/data/spirits.ts` — 5대 지표 계산, N:M 주류 자동 명명, `D~S` 품질 등급 및 기준 단가
- `src/data/catalog.ts` — 순수 물리 영구 블록 카탈로그(포트·비용) 및 경제 상수
- `src/sim/types.ts` — `LiquidMix`, `VesselNode`, `VaporStream`, `SimState` 타입
- `src/sim/thermodynamics.ts` — `dT = dQ / C` 열량 전달, 85°C 탄맛 열화, 끓는점 상변화·응축·이송
- `src/sim/fermentation.ts` — 12~32°C 발효·발효열, 25°C 이상 고온 스트레스, 뚜껑 개방 산화(식초)
- `src/sim/environment.ts` — 칸별 열 확산(상향 부력)·독가스/환기·단열 차단 시뮬레이션
- `src/sim/economy.ts` — 저장고(`★ 잠금`), 재고 주도 소매/원탭 흥정/VIP 프리미엄, 임대료·평판
- `src/sim/engine.ts` — 1층 레거시 `BreweryEngine` 고정 틱 루프 (MVP 3종 테스트 기준)
- `src/sim/gridEngine.ts` — `GridBreweryEngine` (`4×2→6×2` 그리드·A안 다중 2탭 배관·환경·경제 통합)
- `src/render/gridRenderer.ts`, `src/render/canvasRenderer.ts`, `src/render/stageLayout.ts`, `src/render/stageHud.ts`, `src/render/particles.ts` — `4×2→6×2` 그리드 2D 렌더링(열/독가스·오토 파이프·9종 블록) 및 레거시 스테이지 렌더러
- `src/ui/gridControls.ts`, `src/ui/controls.ts`, `src/ui/resultModal.ts`, `src/style.css` — 경영 HUD·단품 상점·저장고(`★ 잠금`)/소매/VIP 드로어 및 결과 모달
- `tests/scenarios.test.ts`, `tests/gridAndEconomy.test.ts` — MVP 3종 및 그리드·환경·배관·경제 검증
- `scripts/verify.sh` — 테스트·타입체크·빌드·불변식·문서 예산 일괄 검증
- `.github/workflows/deploy.yml` — `main`/`master` 푸시 시 테스트·빌드 후 GitHub Pages 자동 배포

## 3. `docs/SPEC.md` 섹션 인덱스 (부분 읽기용)
*(위치 확인: `rg -n "^##" docs/SPEC.md`)*

| 영역 | 섹션 태그 | 핵심 내용 |
| :--- | :--- | :--- |
| 개요·환경 | `§1` | 장르, 분위기, 모바일 가로 PWA, GitHub Pages |
| 기술 스택 | `§2` | Core/Renderer/UI 분리 및 레시피 하드코딩 금지 원칙 |
| 폴더 구조 | `§3` | `data/`, `sim/`, `render/`, `ui/` 모듈 구성 |
| 물리 규칙 | `§4` | 4대 물질 상변화, 열역학·발효·산화, 5대 지표 자동 판정 |
| 마일스톤 1 | `§5` | 1층 벽돌 창고 4대 설비 및 MVP 3종 검증 시나리오 |
| 코어 루프·확장 | `§6` | Schedule I형 경영 루프, 재고 주도 판매, 창발적 공장, 원료 곡선, 마일스톤 2~4 |

## 4. 모듈별 핵심 심볼 지도 (`rg` 부분 읽기용)
- **`src/data/`:** `SUBSTANCES`, `FIXED_DT`, `BLOCK_CATALOG`, `BOTTLE_VOLUME_ML`, `calculateMetrics`, `evaluateSpirit`
- **`src/sim/`:** `BreweryEngine`, `GridBreweryEngine`, `stepEnvironment`, `stepStillPhaseChange`, `stepFermentationAndOxidation`, `generateDailyOffers`, `acceptOffer`, `haggleOffer`
- **`src/render/`:** `GridCanvasRenderer`, `CanvasRenderer`, `STAGE_LAYOUT`, `drawThermometer`, `getGuideMessage`, `ParticleSystem`
- **`src/ui/`:** `GridControlsUI`, `ControlsUI`, `ResultModal`

## 5. 설계 결정 로그 (Why / Rejected)
- **Canvas 2D 렌더러 분리:** 추후 PixiJS 교체가 가능하도록 `CanvasRenderer`가 `SimState` 스냅샷만 단방향 구독 *(기각: 초기부터 PixiJS 도입 — 1층 MVP 단계에서 번들 크기·복잡도 과다)*
- **열량 기반 `dT = dQ / C`:** 화덕은 열량 `dQ`만 가감해 내용물 감소 시 자연스러운 오버슈트 유도 *(기각: 목표 온도 고정 — 증류기 과열/탄맛 물리 재미 상실)*
- **N:M 5대 지표 판정:** 실패작도 식초·주스·스모키 밀주·독주로 자동 판정 *(기각: 고정 레시피 매칭 — 비선형 샌드박스 조합 자유도 제한)*
- **재고 주도 소매→중개상→B2B 계약:** 저장고 재고에 맞는 손님 매칭 후 위탁·정기 계약으로 확장 *(기각: 일일 랜덤 주문 강제 — 공장 설계·재고 관리와 충돌)*
- **1부품=1변화·A안 2탭 배관·다층 그리드:** `4×2→6×2` 그리드 칸별 열/독가스 확산, 포트 다중 2탭 오토 파이프(분류기 블록 없음), 빠른 층 전환+줌아웃 뷰, 물리 한계 기반 `D~S` 천장 *(기각: 1칸 수동 파이프·분류기 블록·묶음 해금 — 모바일 터치 피로 및 초반 진입장벽 과다)*

## 6. 현재 마일스톤
- [x] Step 1: 순수 시뮬레이션 코어(`src/data/`, `src/sim/`) + MVP 3종 시나리오 검증 통과
- [x] Step 2: 1층 벽돌 창고 2D Canvas 렌더링 + 모바일 가로 터치 UI + PWA 빌드
- [x] Step 2.5: GitHub Pages 자동 배포 워크플로(`.github/workflows/deploy.yml`) 구성
- [x] Step 3: 코어 게임 루프 기획 확정(`docs/SPEC.md §6`) 및 1층 플레이테스트 UX 이슈 도출
- [x] Step 4A: 1층 UX 가시성(공정 가이드·50mL 병 단위·설비 상태) 및 선형 온도계(`65/78/85°C`) 수정
- [x] Step 4A.5: 모바일 가로 풀스크린 UI·플로팅 HUD·무스크롤 독·캔버스 직접 탭 개편
- [x] Step 4B-1: 순수 물리 블록·그리드·환경·2탭 배관·`D~S` 등급·저장고/소매/VIP 코어 + 테스트
- [x] Step 4B-2: `1F 4×2→6×2` 그리드 2D 렌더러·오토 파이프 시각화·열/독가스 오버레이·배치/연결 터치
- [x] Step 4B-3: 경영 HUD·단품 상점·저장고(`★ 잠금`)·원탭 흥정/VIP 거래 UI 연결
