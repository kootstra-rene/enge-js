# Deviations from the code rules

What eNGE is deliberately not held to, why, and who decided it. The mdlr monitor reads this
table: the findings of a confirmed row are shown as info, not as warnings. A row that names
nobody in **By** is a proposal until someone confirms it in the monitor's Deviations app.

| Rule | Where | Why | By | Since |
|------|-------|-----|----|-------|
| no-global-write | code | The machine's modules share their parts through `window` (`enge:psx` puts them there), and the recompiler's code, made with `new Function`, can only read globals. eNGE moves to `include` module by module: mdlr-dev story *eNGE shares its machine through include, not window*. | rene | 2026-12-15 |
