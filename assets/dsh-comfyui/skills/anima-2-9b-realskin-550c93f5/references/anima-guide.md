# Anima 路线深度参考（四岗位 NL / 多人防串味 / 三段式扩写 / 512 精简）

本参考文件供 Anima 系工作流按需查阅，覆盖复杂构图、多人同框、长稿扩写与超预算精简规则。

## 一、连贯 NL 的四岗位法则与「所见即所得」

| 岗位 | 负责写什么 | 示例句式 |
|---|---|---|
| **① 编剧** | 画面停在哪一瞬间、正在发生的动作与可见结果 | `Place a girl balancing on one leg under a clear umbrella just after rain, one arm outstretched toward the rainbow.` |
| **② 监督** | 视角机位、主体画幅占比、前中后景与遮挡层次 | `Frame the full body from a low angle, overgrown buildings rising on both sides.` |
| **③ 原画** | 谁对谁做了什么、手部握持与肢体接触点 | `Her left hand grips the transparent umbrella handle tightly.` |
| **④ 摄影** | 光源来向与色温、阴影落点、材质反光与景深 | `Use strong sunlight bursting from the upper left behind the umbrella, wet ground mirroring the sky.` |

- **所见即所得铁律**：落笔前把所有机位推理翻译成「成图里看得见什么」。不写拍摄装置/快门操作，不写不可见心理或前后因果，不写「画面里没有 ××」类负向句。
- **标点与权重**：完整英文陈述句，每句必须以英文句号 `.` 收尾；常规少用权重，确需强调仅用 `(tag:1.2)` 或 `((tag))`，禁用 `[tag]` 与 `BREAK`（扩写长稿一律不用权重）。

## 二、纯文字创作：六步分镜推导法

`① 题材场合 → ② 谁出镜（人数定构图） → ③ 在干什么（姿势 + 视线/接触点） → ④ 在哪里（场景/道具/时间天气） → ⑤ 镜头怎么拍（景别/机位/占幅） → ⑥ 光影调子（主光来向/色温，服从场景逻辑）`

## 三、多人提示词（防串味结构）

适用于 ≥2 个主体同框、人物互动或分格。结构为「**人数段 → 全局段 → 逐角色段 → 末尾归属 NL**」，段间空一行，tag 段尾保留逗号：

```text
2girls,

upper body, cafe, wooden table, window, afternoon, sunlight,

blonde hair, short hair, blue eyes, white blouse, sitting, holding teacup,

black hair, ponytail, brown eyes, red sweater, sitting, holding book, open book,

Two girls sit across a small wooden table in a cafe. The blonde girl on the left has short hair and blue eyes, wears a white blouse, and holds a white teacup in both hands. The girl with a black ponytail on the right has brown eyes, wears a red sweater, and holds an open book while looking over it at the blonde girl. Warm sunlight from the window illuminates the table and the left sides of both faces.
```

- 多人不写 `solo`；未分配到具体人物的 `character` 候选保留在人数段后，不强行指派。
- 具名角色仍须补充基本外貌；原创/未明身份角色用稳定可见指称（如 `the blonde girl on the left`），减少含糊代词 `she / her / they`。
- 分格画面先定义画布行列布局，再用 `In the top-left panel, ...` 逐格写清位置、动作与表情。

## 四、扩写分支（三段式长稿，不限 512 token）

输入若是现成提示词/tag，**原有特征锚点一个不丢不改**，只清掉其中的质量词、`BREAK`、权重语法、画师名与负面词。内部禁用 Markdown 符号（不写 `#`、`**`、`-`），仅靠空行与英文小标题分段：

1. **第一部分：标签锚点**：按 7 槽位补全可见元素（多人走分段结构），空一行写**一句英文氛围锚句**。
2. **第二部分：七层细节描述**（每层至少 2 句、约 30 词，拒绝 `various details` 等空话）：
   - `Composition & Pose:`（机位、占幅、重心、四肢落点、动势、前后层次）
   - `Hair & Head Accessories:`（发色渐变、走向、飞散发丝、高光带、头饰材质）
   - `Face & Expression:`（瞳色高光、眉眼视线、嘴形、肤质受光）
   - `Clothing & Details:`（层叠遮挡、领袖下摆、布料材质光泽、褶皱与风动）
   - `Props & Floating Elements:`（手持物形态与握法、漂浮物分布朝向）
   - `Lighting & Color:`（主光来向色温、轮廓光、阴影落点、材质反射折射、对比色调）
   - `Background:`（背景元素、虚化程度、与主体空间遮挡关系）
3. **第三部分：精炼 ＋ Master**：
   - `[SUBJECT]`：3~5 句清晰确认主体关键外观、道具与主要质感。
   - `[Master Description]`：至少 6 句的高信息密度完整段落（绝不写成敷衍总结），整合层叠细节、动态、光影、材质与镜头故事感。

常用触感与动态词：`satin`, `velvet`, `lace`, `sheer`, `leather`, `embroidered`, `pleated`, `billowing`, `fluttering`, `rim lighting`, `volumetric light shaft`, `dappled light`, `specular highlight`。

校验时启用不限长模式：
- QQ 环境：`qq_validate_anima_prompt(tags=..., nl=..., no_token_limit=true)`
- 命令行环境：`python tools/validate.py --tags ... --nl-file ... --no-token-limit`

## 五、普通分支超过 512 token 时的精简顺序

① 去形容词水词 → ② 合并冗余短句 → ③ 砍“不写模型也会画”的套话（保住编剧句与监督句）→ ④ 仍超限时按低置信度次要背景装饰依次裁剪，严守用户明确锚点与多人各主体核心归属，改完重跑校验直到通过。
