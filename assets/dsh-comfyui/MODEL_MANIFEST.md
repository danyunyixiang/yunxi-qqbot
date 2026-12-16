# ComfyUI 模型权重与自定义节点清单

本清单列出 [`workflows.managed.json`](./workflows.managed.json) 中 3 套受管生图工作流所需的全部 ComfyUI 基础模型、文本编码器、VAE、LoRA、核心节点与自定义节点。

> **说明**：大体积模型权重不会提交到本仓库。请将对应权重按**精确相对路径**（包含子目录名如 `moss/`、`anima/` 以及文件名大小写与空格）放置到本机 ComfyUI 的 `models/` 目录下，确保与 `workflows.managed.json` 中的节点参数一致。

---

## 一、受管工作流总览

| Workflow ID | 显示名称 | 受管技能目录 | 管线概要 | 默认分辨率与采样参数 |
| :--- | :--- | :--- | :--- | :--- |
| `5737792c-4dda-4fc0-a5aa-dfc2549e9401` | MossYume v01（默认首选 · 精绘 / 排版 / 多画幅） | `mossyume-v01-5737792c` | `MossYume_v01_int8` + `Qwen3.5-9B`（`moss_image`）+ `flux2-vae` + 5 LoRA | `1024×1536`，30 步，CFG 4，`er_sde` / `simple` |
| `49deb3d7-fb80-4de3-b145-dd4076b0f211` | Chosen Irises Moody（Anima 氛围快图） | `chosen-irises-moody-49deb3d7` | `Chosen-irises_anima` + `Qwen3-0.6B`（`stable_diffusion`）+ `qwen_image_vae` + 4 LoRA | `1080×1920`，18 步，CFG 1，`euler` / `simple`，denoise `0.95` |
| `550c93f5-da31-4eee-96b3-f5712f9edf89` | Anima 2.9B RealSkin（细腻肤质 / 1.5x 超清放大） | `anima-2-9b-realskin-550c93f5` | `MiaoMiao RealSkin Anima2.9B` + AuraFlow（`shift=3.1`）+ `Qwen3-0.6B`（`qwen_image`）+ `qwen_image_vae` + 1.5× `SesquiLatentUpscale` | 一阶段：`920×1536`，35 步，CFG 4，`er_sde` / `sgm_uniform` → 二阶段：1.5×（约 `1380×2304`），16 步，denoise `0.5` |

---

## 二、ComfyUI 内核版本与自定义节点要求

### 2.1 ComfyUI 内核基线

- **已验证基线版本**：ComfyUI `v0.44.1+`
- **工作流使用的内置核心节点**：
  - `UNETLoader`（需支持 `int8_convrot` 量化权重）
  - `CLIPLoader`（需支持 `moss_image`、`qwen_image`、`stable_diffusion` 三种类型）
  - `VAELoader`、`VAEDecode`
  - `CLIPTextEncode`、`PrimitiveString`
  - `EmptyFlux2LatentImage`、`EmptyLatentImage`
  - `LoraLoaderModelOnly`
  - `ModelSamplingAuraFlow`
  - `KSampler`（采样器：`er_sde`、`euler`；调度器：`simple`、`sgm_uniform`）
  - `SaveImage`

### 2.2 必需自定义节点

| 自定义节点包 | 节点类名（`class_type`） | 使用工作流 | 上游仓库 | 安装与配置说明 |
| :--- | :--- | :--- | :--- | :--- |
| **`SesquiLSR`** | `SesquiLatentUpscale` | Anima 2.9B RealSkin（`550c93f5-...`，节点 #9） | <https://github.com/LoganBooker/SesquiLSR> | 安装至 `<ComfyUI>/custom_nodes/SesquiLSR`。使用 `model_format: "Wan 2.1"`、`scale: 1.5`、`half_precision: true`，配套内置权重 `models/upscaler_Wan21.safetensors`（约 11.8 MB）。 |

#### 安装示例

```bash
cd <ComfyUI>/custom_nodes
git clone https://github.com/LoganBooker/SesquiLSR.git
```

### 2.3 可选自定义节点

- **`ComfyUI-Anima-2.9B-loraPatch`**：标准 `Anima 2.9B RealSkin` 工作流纯底模出图不强依赖此节点；如后续希望在 40-block 的 Anima 2.9B 底模上挂载 28-block 的 Anima v1.0 LoRA，建议安装。

---

## 三、所需模型权重清单

以下所有路径均相对于 `<ComfyUI>/models/`。

### 3.1 Diffusion 主模型 / UNET（`diffusion_models/` 或 `unet/`）

| `<ComfyUI>/models/` 下相对路径 | 约占空间 | 所属工作流 |
| :--- | ---: | :--- |
| `diffusion_models/moss/MossYume_v01_int8_convrot.safetensors` | ~5.04 GiB | MossYume v01 |
| `diffusion_models/anima/Chosen-irises_anima_.safetensors` | ~3.89 GiB | Chosen Irises Moody |
| `diffusion_models/anima/MiaoMiao RealSkin _Anima2.9b_v1_n.safetensors` | ~5.44 GiB | Anima 2.9B RealSkin（注意 `_Anima2.9b_v1_n` 前有一个空格） |

### 3.2 文本编码器 / CLIP（`text_encoders/` 或 `clip/`）

| `<ComfyUI>/models/` 下相对路径 | `CLIPLoader` 类型 | 约占空间 | 所属工作流 |
| :--- | :--- | ---: | :--- |
| `text_encoders/qwen3.5_9b_w4a8_gptq.safetensors` | `moss_image` | ~6.84 GiB | MossYume v01 |
| `text_encoders/qwen_3_06b_base.safetensors` | `stable_diffusion` / `qwen_image` | ~1.11 GiB | Chosen Irises Moody、Anima 2.9B RealSkin |

### 3.3 VAE（`vae/`）

| `<ComfyUI>/models/` 下相对路径 | 约占空间 | 所属工作流 |
| :--- | ---: | :--- |
| `vae/flux2-vae.safetensors` | ~321 MiB | MossYume v01 |
| `vae/qwen_image_vae.safetensors` | ~242 MiB | Chosen Irises Moody、Anima 2.9B RealSkin |

### 3.4 LoRA（`loras/`）

#### MossYume v01 组合（5 个 LoRA）

| 顺序 | `<ComfyUI>/models/` 下相对路径 | `strength_model` | 约占空间 |
| :---: | :--- | :---: | ---: |
| 1 | `loras/moss/Yoneyama Mai_MOSS.safetensors` | `1.2` | ~31 MiB |
| 2 | `loras/moss/moss-masterpieces-moss-timestep.safetensors` | `1.0` | ~265 MiB |
| 3 | `loras/moss/sky02mossv1.safetensors` | `1.0` | ~138 MiB |
| 4 | `loras/moss/moss_context_detaile_tweaker_20261018_rank2.safetensors` | `0.6` | ~9 MiB |
| 5 | `loras/moss/sby1_v1_step1100.safetensors` | `0.7` | ~142 MiB |

#### Chosen Irises Moody 组合（4 个 LoRA）

| 顺序 | `<ComfyUI>/models/` 下相对路径 | `strength_model` | 约占空间 |
| :---: | :--- | :---: | ---: |
| 1 | `loras/anima/anima-turbo-lora-v0.2.safetensors` | `0.7` | ~142 MiB |
| 2 | `loras/anima/Dark_Slider_Anima.safetensors` | `-1.0` | ~12 MiB |
| 3 | `loras/anima/high-contrast aesthetic.safetensors` | `0.5` | ~44 MiB |
| 4 | `loras/anima/mature body.safetensors` | `0.7` | ~175 MiB |

#### Anima 2.9B RealSkin

- 无需挂载 LoRA（纯底模 + `ModelSamplingAuraFlow` `shift=3.1` + `SesquiLatentUpscale` `1.5×`）。

---

## 四、部署与增量合并契约

当 `scripts/deploy.ps1` 将 `assets/dsh-comfyui/` 部署到 `<DSH_HOME>/data/dsh-comfyui/` 时，严格遵循以下安全边界：

1. **工作流按 ID 增量原子合并（`workflows.json`）**：依据 [`workflows.managed.json`](./workflows.managed.json) 按 `workflow.id` 执行 upsert，其他 DSH Profile 自建的非受管工作流原样保留、绝不覆写。
2. **仅同步 3 个受管技能目录（`skills/`）**：只同步上表所列 3 个技能子目录，不影响用户在 ComfyUI 插件下自定义的其他技能。
3. **严禁触碰运行态状态文件**：`assets.json`、`tracked.json`、`current-image.json` 属于本地运行态数据，永不入库，部署时也绝不覆盖。
