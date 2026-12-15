# Craft Brewery Sandbox — Agent Operating Rules

## 1. 프로젝트 기준 & 타겟 전제
- **스택 / 타겟:** TypeScript + Vite 6 + HTML5 Canvas 2D + Vitest / 모바일 웹(PWA, 가로 모드) + GitHub Pages
- **문서 계층 (토큰 상한):**
  - `AGENTS.md` (상주, <= 50줄/4.5KB) — 불변 규칙·작업 프로토콜
  - `docs/ARCHITECTURE.md` (콜드스타트 단일 진입점, <= 100줄/8KB) — 구조·목차·심볼 지도·결정 로그
  - `docs/SPEC.md` (확정 사양, 부분 읽기 전용) | `docs/BACKLOG.md` (미구현 아이디어 큐)

## 2. 절대 깨지면 안 되는 규칙 (Invariants)
1. **순수 시뮬레이션 분리:** `src/sim/`, `src/data/`에는 `document`, `window`, `HTMLCanvasElement` 등 DOM/Canvas 참조 금지.
2. **레시피 하드코딩 금지 & 물리 검증:** 모든 결과는 5대 지표 비율로 자동 판정하며 `npm.cmd test` (MVP 3종 시나리오) 항상 통과.
3. **고정 틱 & 빌드 무결성:** `FIXED_DT` 고정 틱 유지, `npm.cmd run build` 통과 및 `vite.config.ts`의 `base: './'` 유지.
4. **문서 예산 준수:** `AGENTS.md <= 50줄/4.5KB`, `docs/ARCHITECTURE.md <= 100줄/8KB` (`bash scripts/verify.sh`로 검증).

## 3. 작업 방식 (지연 로드 + 승인 우선 + 원샷 마무리)
1. **지연 컨텍스트 로드:** 새 대화는 `docs/ARCHITECTURE.md` 1개만 우선 읽고, `docs/SPEC.md`는 `rg -n "^##" docs/SPEC.md`로 해당 `§N` 섹션만 부분 읽기한다. `BACKLOG.md`는 기획/승격 시에만 로드한다.
2. **승인 우선:** 코드·문서 수정 전 반드시 요약/설계안을 제시하고 사용자 승인("진행해", "확정") 후 편집한다.
3. **원샷 마무리:** 구현 완료 후 `bash scripts/verify.sh` (`VERIFY OK`) 통과 → 필요 시 `ARCHITECTURE.md`/`SPEC.md` 동기화 → Conventional Commit → 3줄 핸드오프 요약 출력.
