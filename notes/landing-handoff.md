# Handoff Spec: g.gearservice 랜딩 (2026-12 재설계)

> **2026-12-29:** 첫 페이지(`/`)는 이제 이 문서의 랜딩이 아니라 `src/pages/index.astro`(두 빛)이다. 작품 소개(Made, Next)는 없다.
> 스타일 `src/styles/light.css`, 움직임 `src/scripts/light.js`, 셰이더 `src/scripts/light.frag`.
> 아래 내용은 컬러웨이 주소(`/white/` `/black/` `/green/` `/yellow/` `/red/white/` `/red/black/`)에 남아 있는 이전 랜딩의 설명이다.

## Overview

팀을 자세히 소개하던 페이지를 **방향성 · 추구미 · 했던 것들 · 하고 싶은 것들**을 말하는 한 페이지로 다시 짰다.
레퍼런스는 santalarch.com. 가져온 것은 문법이다: 화면 폭을 꽉 채우는 워드마크, 위에서 아래까지 이어지는 세로 그리드 라인,
워드마크 밑에 붙는 한 줄 헤더, 종이색과 잉크색이 번갈아 나오는 섹션, 고정된 그림 옆으로 지나가는 챕터, 하나씩 열리는 목록.
레퍼런스의 3D 큐브 타이포 같은 고유 효과, 문구, 이미지는 가져오지 않았고 그 자리는 우리 마크(두 아크와 렌즈)가 맡는다.

| 순서 | 섹션 | 바탕 | 하는 말 | 파일 |
|---|---|---|---|---|
| 0 | 워드마크(h1) + 헤더 + 히어로 = 첫 화면 | 종이 | 서울의 프로덕트 팀, 작은 소프트웨어를 만들고 계속 굴린다 | `Landing.astro` `Header.astro` `Hero.astro` |
| 01 | Direction (방향성) | 종이 | 큰 문장 하나 + 챕터 3개. 팀 소개는 챕터의 라벨 한 줄이 전부 | `Direction.astro` |
| 02 | Taste (추구미) | 잉크 | 습관 4개를 한 문단으로, 그리고 각각의 실물 견본 | `Taste.astro` |
| 03 | Made (했던 것들) | 종이 | 만든 것 6개. 라이브 3개는 실제 화면, 나머지 3개는 상태가 붙은 목록 | `Made.astro` `Embed.astro` |
| 04 | Next (하고 싶은 것들) | 잉크 | 순서만 있고 날짜는 없는 위시리스트 6개 | `Next.astro` |
| 05 | Contact | 종이 | 문장 하나, 메일 블록 하나(페이지의 유일한 액센트) | `Contact.astro` |
| – | Footer | 종이 | 열 때와 같은 워드마크로 닫는다 | `Footer.astro` |

문구는 전부 `src/data/content.ts` 한 파일에 있다. 삭제한 컴포넌트: `Work` `Case` `Thesis` `Team` `Log` `SectionHead` `Status` `Glyph`.

## Layout

- **그리드**: 8열(760px 이하 4열), 열 사이 간격 0. 좌우 여백은 같다(`--pad-x`). `.g`가 열을 만들고 자식은 `grid-column`으로 자리를 잡는다.
- **세로 라인**: `.lined`가 각 띠에 `linear-gradient` 배경으로 열 경계선을 그린다. 모든 띠가 같은 x에 그리므로 페이지 전체에 한 벌의 선으로 보인다.
- **왼쪽 기준선은 하나**: 글과 블록 모두 열 경계선 위에서 시작한다. 선에서 띄우는 거터는 없다.
- **첫 화면**: 워드마크 높이(`--brand-h`, 폭에서 계산) + 헤더(`--nav-h`) + 히어로 = 정확히 `100svh`. 1440×900과 375×812에서 히어로 하단이 화면 하단과 일치함을 확인했다.
- **섹션 여백**: 위아래 `--sec`. 섹션 안의 큰 덩어리 사이도 `--sec`.
- **바탕 반전**: `.invert`가 `--bg`와 `--fg`를 맞바꾸고, 거기서 파생되는 `--soft` `--line` `--grid` `--mark`가 따라간다. 여섯 컬러웨이 전부에서 동작한다(`/`, `/black/`, `/green/`, `/red/white/` 확인).

## Design Tokens Used

| Token | Value | Usage |
|---|---|---|
| `--fs-label` | 12px | 라벨, 헤더 탭, 상태, 버튼 |
| `--fs` | 14px | 본문 |
| `--fs-mid` | clamp(22px, 2.7vw, 40px) | 히어로 문장, Taste 문단, h3 전부 |
| `--fs-display` | clamp(40px, 6.2vw, 104px) | 섹션마다 하나뿐인 큰 문장(h2) |
| `--cols` | 8 (≤760px: 4) | 그리드 열 수 |
| `--pad-x` | clamp(16px, 2.4vw, 36px) | 좌우 여백 |
| `--pad` | 16px | 워드마크와 푸터의 위아래 |
| `--nav-h` | 44px | 헤더 높이, sticky 요소의 기준 |
| `--sec` | clamp(96px, 16svh, 176px) | 섹션 여백 |
| `--ease-out` | cubic-bezier(0.23, 1, 0.32, 1) | 페이지의 유일한 이징 |
| `--soft` | fg 68% + bg | 보조 글자(본문 크기에서 4.5:1 이상) |
| `--line` | fg 22% + bg | 줄 사이 헤어라인, 프레임 테두리 |
| `--grid` | fg 9% + bg | 세로 그리드 라인 |
| `--accent` / `--on-accent` | 컬러웨이 값 | Contact의 메일 블록 한 곳 |
| `--paper` / `--ink` | 컬러웨이의 원래 bg / fg | `.invert`가 맞바꿀 때 읽는 값 |

글자 크기는 네 개뿐이다. 다섯 번째를 만들지 말 것(Taste의 "Four type sizes" 견본이 이 토큰들을 그대로 보여 준다).

## Components

| Component | Props | Notes |
|---|---|---|
| `Header` | – | sticky, 반투명(blur 14px). 밑에 깔린 섹션이 `.invert`면 자신도 `.invert`가 된다. 탭은 `content.nav[].col` 열에 놓인다 |
| `Hero` | – | 프로젝트 수는 `made` 데이터에서 센다. 숫자를 직접 적지 말 것 |
| `Direction` | – | 챕터의 `part`(T/B/C)가 마크의 채워질 부분을 정한다 |
| `Taste` | – | 견본은 `specs[].id`로 고른다: `line` `type` `color` `motion`. 스와치는 `colorways.ts`의 `routes`에서 만든다 |
| `Made` | – | `feature`(직접 플레이) / `tools`(라이브 미니어처) / `rows`(목록) 세 층 |
| `Embed` | `name` `href` | 재생 전에는 블러, 재생 중에는 포인터가 올라가 있는 동안 페이지 스크롤이 멈춘다(`motion.ts`의 `scrolllock`) |
| `Next` | – | `<details name="next">` 여섯 개. 하나를 열면 나머지가 닫히는 건 브라우저 기본 동작이다 |
| `Mark` | `lit` `wire` `split` | 그대로. `split`이면 T/C/B를 CSS로 따로 켤 수 있다 |

## States and Interactions

| Element | State | Behavior |
|---|---|---|
| 헤더 탭 | 기본 / hover / 현재 | `--soft` → `--fg`(150ms) / 현재 섹션은 밑줄이 그어진 채로 유지, `aria-current` |
| 헤더 | 종이 위 / 잉크 위 | 바탕과 글자색이 250ms에 걸쳐 바뀐다 |
| 밑줄 링크(`.u`) | hover | 밑줄이 왼쪽에서 그려진다(250ms) |
| Direction 챕터 | 현재 / 나머지 | 현재: 윗선과 제목이 `--fg`. 나머지: 제목이 `--soft`. 본문은 항상 읽힌다 |
| Direction 마크 | 챕터 진입 | 그 챕터의 부분이 300ms에 채워지고 카운터가 `01 / 03`으로 바뀐다 |
| Taste 견본 행 | hover | `line`: 마크가 채워진다. `motion`: 점이 곡선의 끝으로 간다(700ms) |
| 스와치 | hover / press / 현재 | 2px 뜬다 / 0.94로 눌린다 / 바깥 테두리. 클릭하면 그 컬러웨이의 `#taste`로 이동 |
| Play / Pause | hover / press | 색이 채워진다 / 0.97로 눌린다. 재생하면 블러가 400ms에 걷힌다 |
| 미니어처 | hover / press | 프레임이 12% 덮이고 버튼이 채워진다 / 버튼 0.97. 프레임 전체가 링크이고 같은 탭에서 열린다 |
| Next 항목 | hover / 열림 | 제목이 6px 밀리고 다른 제목이 흐려진다 / 높이 300ms, `+`가 45° 돌아 `×` |
| 메일 블록 | hover / press | 밝기 1.12, 화살표가 4px 대각선으로 / 0.985 |
| 포커스 | 키보드 | 2px 실선, 3px 띄움. 건너뛰기 링크가 첫 Tab에 나온다 |

## Responsive Behavior

| Breakpoint | Changes |
|---|---|
| > 760px | 8열. Direction은 마크(1–4열) 고정 + 챕터(5–8열). Next는 제목(1–4열) 고정 + 목록(5–8열). 도구 두 개가 나란히 |
| ≤ 760px | 4열. 헤더는 마크 + 탭 5개를 한 줄에 펼치고 시계는 숨긴다. Direction의 마크는 헤더 밑에 붙는 얇은 띠가 된다. Next의 제목은 고정을 풀고 목록 위로. 도구는 세로로 쌓인다. 견본은 글 아래로 |
| 터치 | hover 효과는 전부 `(hover: hover) and (pointer: fine)` 안에 있다. 누를 수 있는 것은 전부 44px 이상(375px에서 측정, 건너뛰기 링크 36px만 예외) |

## Edge Cases

- **JS 없음**: 글은 전부 보인다. Direction은 첫 챕터가 켜진 상태로 서 있다. 임베드는 블러 상태로 남아 재생되지 않으므로 그 위의 "Open regiontype.com" 링크가 길이다.
- **스크롤 구동 애니메이션 미지원 브라우저**: Taste 문단이 처음부터 전부 밝다(`@supports`로 감쌌다).
- **`::details-content` 미지원**: 항목이 애니메이션 없이 바로 열린다.
- **regiontype.com 임베드**: 그 사이트의 CSP가 `gdotgear.services`에서만 프레임을 허용한다. 로컬과 프리뷰 도메인에서는 회색 판으로 보이는 게 정상이고, 배포 도메인에서만 뜬다.
- **긴 이름**: h3는 줄바꿈된다. 메일 주소는 `overflow-wrap: anywhere`.
- **항목 수 변경**: Hero와 Made의 숫자는 데이터 길이에서 나오므로 `content.ts`만 고치면 된다. Next 항목은 몇 개든 된다.
- **컬러웨이 전환**: 같은 탭 세션에서는 오프닝을 다시 틀지 않는다(`sessionStorage`의 `intro`).

## Animation / Motion

움직이는 것은 `transform`과 `opacity`뿐이다(예외 둘: 아코디언 높이, 색 전환). 이름은 animation-vocabulary의 용어다.

| Element | Trigger | Animation | Duration | Easing |
|---|---|---|---|---|
| 워드마크 | 로드, 탭 세션당 1회 | Reveal: 자기 기준선 밑에서 올라온다(`translateY(101%)`, 부모가 clip) | 1000ms | `--ease-out` |
| 히어로 문장 3개 | 로드 | Stagger: Fade in + 14px 위로, 350ms 뒤부터 70ms 간격 | 700ms | `--ease-out` |
| 히어로 마크 | 로드 | Scale in: 0.97 → 1 + fade | 900ms, 450ms 지연 | `--ease-out` |
| Direction 마크 | 챕터가 화면 60% 선을 지날 때 | Crossfade: 해당 부분 opacity 0 → 1 | 300ms | `--ease-out` |
| Taste 문단 | 스크롤 | Scroll-driven animation: 단어별 opacity 0.25 → 1, 단어마다 구간이 1.05%씩 밀린다 | 스크롤에 묶임 | linear |
| 밑줄 | hover | Line drawing: `background-size` 0 → 100% | 250ms | `--ease-out` |
| 버튼, 스와치, 메일 블록 | press | Press feedback: scale 0.94–0.985 | 160ms | `--ease-out` |
| Next 항목 | 클릭 | Accordion: `block-size` 0 ↔ auto, `+` 45° 회전 | 300ms / 250ms | `--ease-out` |
| 헤더 | 밑의 섹션이 바뀔 때 | 바탕과 글자색 전환 | 250ms | ease |
| 임베드 | Play / Pause | Blur 4px ↔ 0, 가장자리 블러 띠 134px ↔ 40px | 400ms | `--ease-out` |
| 페이지 스크롤 | 휠 | Lenis(lerp 0.07, wheelMultiplier 0.7). 터치와 reduced-motion에서는 꺼진다 | – | – |

**Reduced motion**: 오프닝은 200ms opacity만, 스크롤 구동과 Lenis는 꺼지고, 나머지 전환은 즉시 바뀐다.
**Reduced transparency**: 헤더가 불투명해진다.

### 모션 감사 (improve-animations 기준, 빌드 뒤 자체 점검)

| # | Severity | Category | Location | Finding | 처리 |
|---|---|---|---|---|---|
| 1 | MEDIUM | Accessibility | `Direction.astro` 챕터 | 현재가 아닌 챕터를 opacity 0.38로 낮춰 본문 대비가 2.6:1까지 떨어졌다 | 고침: 제목 색만 `--soft`로 |
| 2 | MEDIUM | Easing & duration | `Direction.astro` 마크 | 상태 표시인데 400ms | 고침: 300ms |
| 3 | LOW | Accessibility | `global.css` `.u` | reduced-motion에서도 밑줄이 그려졌다 | 고침 |
| 4 | LOW | Performance | `Embed.astro` `.edge` | `backdrop-filter` 6겹(최대 32px)이 재생 전환 동안 다시 그려진다. 예전 코드 그대로 옮긴 것 | 그대로 둠. Safari에서 끊기면 겹을 줄일 것 |
| 5 | LOW | Performance | `.u`, 챕터 제목 | `background-size`와 `color`는 paint를 일으킨다. 작은 글자라 비용은 작다 | 그대로 둠 |

찾지 못한 것: `transition: all`, `scale(0)`, `ease-in`, hover 게이트 없는 모션, reduced-motion 누락.
**느낌 확인이 필요한 곳**(코드로는 판단할 수 없다): Taste 문단의 구간(16%에서 시작, 단어당 1.05%)과 Lenis 위에서의 체감, 임베드 블러 전환. DevTools의 Animations 패널에서 느리게 돌려 볼 것.

## Copy

목소리: 건조하고 짧다. "we"는 팀, 문장은 대개 8–16단어. 자기 칭찬 형용사 없음. 브랜드 문장은 "Let's cross paths." 하나.

| 자리 | 문구 | 이유 |
|---|---|---|
| h1 | (워드마크) + 스크린리더용 ", a product team in Seoul" | 가장 큰 것이 h1이어야 하고, 무엇인지 말해야 한다 |
| 히어로 | A product team in Seoul. We make small software and keep it running after launch. | 무엇인지, 어디인지, 무엇을 하는지 한 문단에 |
| 히어로 링크 | Read the direction ↓ | 동사 + 대상. "Scroll" 같은 명령형 대신 |
| 메일 블록 | Email g@gearservicevanguard.com ↗ | 동사 + 받는 것. 주소가 곧 라벨이라 같은 목적지에 라벨이 둘이 되지 않는다 |
| 임베드 | Play regiontype.com / Pause | 무엇이 재생되는지 이름으로 |
| 미니어처 | Open Untitledboard ↗ | 여는 것의 이름 |
| Next 부제 | A wish list in rough order. None of it has a date. | 약속이 아니라는 한계를 먼저 말한다 |

메일 블록 대안: `Write to the team`(주소가 안 보인다), `Send us a message`(폼을 기대하게 한다). 지금 것이 가장 정확하다.
번역 메모: 한국어판을 만들면 "cross paths"는 마크의 교차를 가리키는 말장난이라 직역하지 말 것.

## Accessibility Notes

- 순서: 건너뛰기 링크 → 헤더(마크, 탭 5개) → 히어로 링크 → 스와치 6개 → Play → 열기 링크들 → Next 항목 6개 → 메일 → GitHub → 맨 위로.
- 제목: h1(워드마크) → 섹션마다 h2 하나 → 항목은 h3. 건너뛰는 단계 없음.
- 헤더의 현재 탭은 `aria-current="true"`. 스와치는 `aria-label="Green colorway"` 형식이고 현재 것에 `aria-current`.
- 미니어처 iframe은 `inert` + `tabindex="-1"`. 임베드 iframe은 재생 전 `inert`, Play를 누르면 풀리고 포커스가 Pause로 간다.
- Next는 네이티브 `<details>`라 Enter와 Space로 열리고 상태를 브라우저가 알린다.
- 시계는 `aria-label="Time in Seoul"`.

## 체커 결과 (taste-skill)

- `copy-lint`: **FAIL 0**, WARN 1(`copy-numbered`: 섹션 번호 5개와 Next 순서 번호. Next는 순서가 내용이라 남겼다).
- `gate.mjs`: **GATE: FAIL 37 (round 1 of 3)**. 내용은 아래와 같다.
  - 고친 것: 본문 대비, 왼쪽 기준선 두 개(`off-grid`), 히어로 하단 여백, 문단 끝 외톨이 단어.
  - 레퍼런스를 따르기로 해서 남긴 것: 섹션이 1–2화면이 아님(`section-height` `one-section`), 좌우 여백 35px(키트는 64–120px), 섹션 안 헤어라인(`section-air`), 그림이 왼쪽인 분할(`split-pair`), 오른쪽 정렬 3줄 문장(`stagger`), 스크롤에 따라 바탕이 바뀌는 헤더(`nav-family`), 키트의 nav/버튼 마크업이 아님(`nav` `cta`).
  - 환경 탓: regiontype.com 프레임이 로컬에서 막힘(`assets`).
  - 판단이 갈리는 것: h1이 글자 크기로는 14px로 읽힌다(`heading-scale`, 실제로는 워드마크 SVG), 동사로 시작하는 h3들(`copy-headings`).

## 정해야 할 것

1. **Direction, Taste, Next의 문구는 초안이다.** 기존 문구와 작업 로그에서 끌어온 것이고, 특히 Next의 3–5번(minimetrotype 정식 게임화, reportal 공개, 팀 도구 외부 공개)은 추정이다. `content.ts`에서 고치면 된다.
2. **Untitledboard와 Companior를 공개 랜딩에 올렸다.** 둘 다 `noindex`인 팀 도구다. 빼려면 `made.tools`를 비우면 되고 숫자는 알아서 맞는다.
3. **og:image와 파비콘이 없다.** 공유했을 때 그림이 안 붙는다.
4. **언어**: 기존대로 영어다. 한국어판이 필요하면 `content.ts`만 한 벌 더 있으면 된다.
