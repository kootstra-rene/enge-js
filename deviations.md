# Deviations from the code rules

What eNGE is deliberately not held to, why, and who decided it. The mdlr monitor reads this
table: the findings of a confirmed row are shown as info, not as warnings. A row that names
nobody in **By** is a proposal until someone confirms it in the monitor's Deviations app.

| Rule | Where | Why | By | Since |
|------|-------|-----|----|-------|
| no-function-constructor | code/psx/rec.js | The recompiler: it turns MIPS blocks into JavaScript functions as the game runs, which is what makes the emulator fast enough. The code gets the machine's parts as parameters, and uses no globals. | rene | 2026-12-16 |
