# ComfyUI Model & Custom Node Manifest

This manifest lists every ComfyUI model weight, text encoder, VAE, LoRA, core feature, and custom node required by the managed workflows in [`workflows.managed.json`](./workflows.managed.json).

> **Note:** Model weights are not committed to this repository. Place each file at the exact relative path under your ComfyUI `models/` directory (exact filenames, casing, spaces, and subdirectories such as `moss/` and `anima/` must match the node inputs in `workflows.managed.json`).

---

## 1. Managed Workflows Overview

| Workflow ID | Display Name | Managed Skill Dir | Pipeline Summary | Default Resolution & Sampling |
| :--- | :--- | :--- | :--- | :--- |
| `5737792c-4dda-4fc0-a5aa-dfc2549e9401` | MossYume v01（默认首选 · 精绘 / 排版 / 多画幅） | `mossyume-v01-5737792c` | `MossYume_v01_int8` + `Qwen3.5-9B` (`moss_image`) + `flux2-vae` + 5 LoRAs | `1024×1536`, 30 steps, CFG 4, `er_sde` / `simple` |
| `49deb3d7-fb80-4de3-b145-dd4076b0f211` | Chosen Irises Moody（Anima 氛围快图） | `chosen-irises-moody-49deb3d7` | `Chosen-irises_anima` + `Qwen3-0.6B` (`stable_diffusion`) + `qwen_image_vae` + 4 LoRAs | `1080×1920`, 18 steps, CFG 1, `euler` / `simple`, denoise `0.95` |
| `550c93f5-da31-4eee-96b3-f5712f9edf89` | Anima 2.9B RealSkin（细腻肤质 / 1.5x超清放大） | `anima-2-9b-realskin-550c93f5` | `MiaoMiao RealSkin Anima2.9B` + AuraFlow (`shift=3.1`) + `Qwen3-0.6B` (`qwen_image`) + `qwen_image_vae` + 1.5× `SesquiLatentUpscale` | Pass 1: `920×1536`, 35 steps, CFG 4, `er_sde` / `sgm_uniform` → Pass 2: 1.5× (`~1380×2304`), 16 steps, denoise `0.5` |

---

## 2. ComfyUI Core & Custom Node Requirements

### 2.1 ComfyUI Core Version

- **Verified Baseline:** ComfyUI `v0.44.1+`
- **Built-in Nodes Used Across Managed Workflows:**
  - `UNETLoader` (including quantized `int8_convrot` weights)
  - `CLIPLoader` with types `moss_image` (`Qwen3.5-9B` W4A8 GPTQ), `qwen_image`, and `stable_diffusion`
  - `VAELoader`, `VAEDecode`
  - `CLIPTextEncode`, `PrimitiveString`
  - `EmptyFlux2LatentImage`, `EmptyLatentImage`
  - `LoraLoaderModelOnly`
  - `ModelSamplingAuraFlow`
  - `KSampler` (samplers: `er_sde`, `euler`; schedulers: `simple`, `sgm_uniform`)
  - `SaveImage`

### 2.2 Required Custom Nodes

| Custom Node Package | Node Class (`class_type`) | Used By Workflow | Upstream Repository | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **`SesquiLSR`** | `SesquiLatentUpscale` | Anima 2.9B RealSkin (`550c93f5-...`, Node #9) | <https://github.com/LoganBooker/SesquiLSR> | Install into `<ComfyUI>/custom_nodes/SesquiLSR`. Uses `model_format: "Wan 2.1"`, `scale: 1.5`, `half_precision: true` with bundled weight `models/upscaler_Wan21.safetensors` (~11.8 MB). |

#### Installation Example

```bash
cd <ComfyUI>/custom_nodes
git clone https://github.com/LoganBooker/SesquiLSR.git
```

### 2.3 Optional Custom Nodes

- **`ComfyUI-Anima-2.9B-loraPatch`**: Not required by the stock `Anima 2.9B RealSkin` workflow (which runs pure base weights with no LoRAs), but recommended if you later attach 28-block Anima v1.0 LoRAs onto 40-block Anima 2.9B checkpoints.

---

## 3. Required Model Files

All paths below are relative to `<ComfyUI>/models/`.

### 3.1 Diffusion Models / UNETs (`diffusion_models/` or `unet/`)

| Relative Path under `<ComfyUI>/models/` | Approx. Size | Required By |
| :--- | ---: | :--- |
| `diffusion_models/moss/MossYume_v01_int8_convrot.safetensors` | ~5.04 GiB | MossYume v01 |
| `diffusion_models/anima/Chosen-irises_anima_.safetensors` | ~3.89 GiB | Chosen Irises Moody |
| `diffusion_models/anima/MiaoMiao RealSkin _Anima2.9b_v1_n.safetensors` | ~5.44 GiB | Anima 2.9B RealSkin *(note space before `_Anima2.9b_v1_n`)* |

### 3.2 Text Encoders / CLIP (`text_encoders/` or `clip/`)

| Relative Path under `<ComfyUI>/models/` | `CLIPLoader` Type | Approx. Size | Required By |
| :--- | :--- | ---: | :--- |
| `text_encoders/qwen3.5_9b_w4a8_gptq.safetensors` | `moss_image` | ~6.84 GiB | MossYume v01 |
| `text_encoders/qwen_3_06b_base.safetensors` | `stable_diffusion` / `qwen_image` | ~1.11 GiB | Chosen Irises Moody, Anima 2.9B RealSkin |

### 3.3 VAEs (`vae/`)

| Relative Path under `<ComfyUI>/models/` | Approx. Size | Required By |
| :--- | ---: | :--- |
| `vae/flux2-vae.safetensors` | ~321 MiB | MossYume v01 |
| `vae/qwen_image_vae.safetensors` | ~242 MiB | Chosen Irises Moody, Anima 2.9B RealSkin |

### 3.4 LoRAs (`loras/`)

#### MossYume v01 Stack (5 LoRAs)

| Order | Relative Path under `<ComfyUI>/models/` | `strength_model` | Approx. Size |
| :---: | :--- | :---: | ---: |
| 1 | `loras/moss/Yoneyama Mai_MOSS.safetensors` | `1.2` | ~31 MiB |
| 2 | `loras/moss/moss-masterpieces-moss-timestep.safetensors` | `1.0` | ~265 MiB |
| 3 | `loras/moss/sky02mossv1.safetensors` | `1.0` | ~138 MiB |
| 4 | `loras/moss/moss_context_detaile_tweaker_20261018_rank2.safetensors` | `0.6` | ~9 MiB |
| 5 | `loras/moss/sby1_v1_step1100.safetensors` | `0.7` | ~142 MiB |

#### Chosen Irises Moody Stack (4 LoRAs)

| Order | Relative Path under `<ComfyUI>/models/` | `strength_model` | Approx. Size |
| :---: | :--- | :---: | ---: |
| 1 | `loras/anima/anima-turbo-lora-v0.2.safetensors` | `0.7` | ~142 MiB |
| 2 | `loras/anima/Dark_Slider_Anima.safetensors` | `-1.0` | ~12 MiB |
| 3 | `loras/anima/high-contrast aesthetic.safetensors` | `0.5` | ~44 MiB |
| 4 | `loras/anima/mature body.safetensors` | `0.7` | ~175 MiB |

#### Anima 2.9B RealSkin

- No LoRAs required (uses pure base UNET + `ModelSamplingAuraFlow` `shift=3.1` + `SesquiLatentUpscale` `1.5×`).

---

## 4. Deployment & Incremental Merge Contract

When `scripts/deploy.ps1` deploys `assets/dsh-comfyui/` into `<DSH_HOME>/data/dsh-comfyui/`:

1. **Workflows (`workflows.json`)**: Performs an **incremental atomic upsert by `workflow.id`** using [`workflows.managed.json`](./workflows.managed.json). Non-managed user workflows (e.g., workflows used by other DSH profiles) are preserved untouched.
2. **Skills (`skills/`)**: Syncs **only** the 3 managed skill directories listed in Section 1 (`mossyume-v01-5737792c`, `chosen-irises-moody-49deb3d7`, `anima-2-9b-realskin-550c93f5`).
3. **Runtime State Files Never Touched**: `assets.json`, `tracked.json`, and `current-image.json` are local runtime state and are never included in this repository or overwritten by deployment.
