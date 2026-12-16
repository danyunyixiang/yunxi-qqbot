# MossYume Layout 规范（像素坐标 JSON 排版）

用于**海报、多格漫画、精确画面文字排版、多物体严格空间定位**等场景。AI 只需编写易读的绝对像素草稿 JSON，所有中心化坐标换算与序列化一律交由编译器完成——**严禁 AI 手算 `abs_centralized / yxyx` 坐标**。

## 一、草稿 Schema（唯一合法格式）

顶层必须是包含以下 6 个必填字段的 JSON 对象（编译器会拒绝一切未知字段）：

- `width`, `height`：正整数且为 **16 的倍数**，与最终出图分辨率完全一致（编译输出会移除这两个字段，因此**提交 `comfyui_workflow run` 时必须显式传相同的 `width` 与 `height`**）。
- `bbox_coord_space`：固定为 `"abs"`。
- `bbox_format`：固定为 `"xyxy"`（从画布左上角起算：`[x_min, y_min, x_max, y_max]`，范围 `0..width` 与 `0..height`）。
- `summary`：全局画面描述对象
  - `caption`（必填，非空字符串）：整体视觉基调、画风、光影与构图关系。
  - `meta`（可选，字符串数组）：媒介/体裁标签，如 `["poster", "anime illustration"]`。
  - `canvas`（可选）：`"single"` | `"multi_panel"` | `"collage"`。
  - `palette`（可选，字符串数组）：整体主色调。
- `items`：非空扁平数组（**禁止嵌套 `children` / `parent` / `id` / `elements`**），每个元素包含：
  - `label`（必填）：`"object"` | `"character"` | `"text"`。
  - `caption`（必填，非空字符串）：该元素的可见外观；`text` 项需说明字形、字重、颜色与排版质感。
  - `bbox`（必填）：`[x_min, y_min, x_max, y_max]` 绝对像素框。
  - `text`（`label == "text"` 时**必填**）：要渲染的精确字符，预期换行用 JSON `\n` 表示。
  - `tags`、`palette`（可选，字符串数组）：仅在提供有效视觉信息时添加。

> 框是**位置标注**，不是让模型画边框或贴纸；自然遮挡与重叠完全允许。需要独立定位的文字拆成独立 `text` 项；仅仅是混排字体无需硬拆。

## 二、草稿示例（1536×1024 横版海报）

```json
{
  "width": 1536,
  "height": 1024,
  "bbox_coord_space": "abs",
  "bbox_format": "xyxy",
  "summary": {
    "meta": ["product campaign", "studio photography"],
    "canvas": "single",
    "caption": "A warm studio campaign for a handmade ceramic cup, with an ivory backdrop, soft side lighting and restrained dark-green typography. Keep the ceramic texture tactile and the composition calm."
  },
  "items": [
    {
      "label": "object",
      "caption": "An ivory ceramic cup with a rounded handle, fine speckled glaze and a soft contact shadow, photographed at a three-quarter angle.",
      "bbox": [176, 224, 800, 864]
    },
    {
      "label": "text",
      "caption": "Large dark-green Chinese title in crisp, moderately heavy lettering, with generous spacing and no backing panel.",
      "text": "把日常，过成诗。",
      "bbox": [928, 272, 1408, 448]
    },
    {
      "label": "text",
      "caption": "Smaller dark-green Chinese supporting copy, comfortably legible on two lines.",
      "text": "一杯温暖\n一刻从容",
      "bbox": [928, 512, 1376, 656]
    }
  ]
}
```

## 三、编译与出图流程

1. **调用编译器校验并生成单行 JSON**：
   - **QQ 环境**：调用 `qq_compile_moss_layout(draft_json=...)`；
   - **命令行环境**：写入草稿后执行 `python tools/compile_prompt.py <draft.json> --output <prompt.txt>`。
   - 校验报错时修正草稿后重新编译，**绝不绕过编译器手写中心化 JSON**。
2. **提交 MossYume 出图**：
   - 将编译得到的单行 JSON 原样填入 `正向提示词`，**严禁添加任何质量词前缀或换行缩进**；
   - 必须显式传入与草稿完全一致的 `width` 和 `height`（16 的倍数）；
   - 保持 `负向提示词` 不传（沿用工作流自带负面词）。

## 四、排版自查清单

- `width`、`height` 是否为 16 的倍数，且与实际出图传参完全一致？（常用档位：`1024×1024`、`1024×1536`、`1536×1024`）
- 每条 `text` 是否逐字匹配用户原话、标点与换行？
- 框的面积在当前分辨率下是否装得下对应字数与字号？宁可放大框或重排构图，不要偷偷删字或把字挤扁。
- 所有 `caption` 中是否彻底清除了坐标数字、JSON 字段名与流程说明？
