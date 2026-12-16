import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { listFilesRecursive } from './atomic-fs.js';
import { fetchComfyImage } from './comfy.js';
import {
  compileMossLayout,
  runSandboxedAnimaValidator,
  runSandboxedTagger,
} from './prompt-tools.js';
import {
  STICKER_IMAGE_EXTS,
  buildAllowedStickerSources,
  isUnderAllowedRoots,
  listStickers,
  saveSticker,
  sendSticker,
} from './stickers.js';
import {
  buildVoiceCatalogHint,
  describeDefaultVoice,
  executeTtsSpeak,
} from './tts.js';

/**
 * Create the 8 sandbox-safe AI tool registrar with explicit reregisterTools() support
 * so hot-saved voice lists / TTS backend immediately refresh AI tool descriptions.
 */
export function createMediaToolRegistrar(ctx, controller) {
  let disposers = [];
  let registerCount = 0;

  function unregisterAll() {
    for (const d of disposers) {
      try { d?.(); } catch {}
    }
    disposers = [];
  }

  function registerWith(tools) {
    if (typeof tools?.register !== 'function') return registerCount;
    unregisterAll();

    const rt = controller.getRuntime();
    const voiceCatalogHint = buildVoiceCatalogHint(rt.fishDefaultVoiceId, rt.fishVoices);
    const defaultVoiceName = describeDefaultVoice(rt.fishDefaultVoiceId, rt.fishVoices);
    const deps = controller.deps ?? {};

    const ttsToolDescription =
      rt.ttsBackend === 'fish'
        ? `调用 Fish Audio 云端语音引擎（${rt.fishModel}）合成语音条并按日期归档至 ${rt.ttsOutputDir}，生成后请立刻调用 qq_send_voice(file) 发送到 QQ。` +
          '【防冷场流程】调用本工具前请先用 qq_send 给对方回一句简短自然的文字，再合成并发送语音条。' +
          `【音色选择与换声说明】${voiceCatalogHint} 平时默认留空 voice 使用「${defaultVoiceName}」；若换用非默认音色，请在发语音前的文字里自然告知对方。传入不存在的音色名会直接报错。` +
          '【情绪标签】Fish S3 支持在 text 中穿插英文内联情绪标签（如 [chuckle]、[laugh]、[whisper]、[sigh]）。'
        : `调用本机 Qwen3-TTS VoiceDesign 模型生成语音条（WAV），按日期归档到 ${rt.ttsOutputDir}，生成后请立刻调用 qq_send_voice(file) 发给 QQ。` +
          '【重要流程】调用前请先用 qq_send 给用户回一句简短的话，避免对方干等。';

    const voiceParamDesc =
      rt.ttsBackend === 'fish'
        ? `要使用的音色预设名（留空默认用「${defaultVoiceName}」）。${voiceCatalogHint}`
        : '可选音色备注（local 模式下主要使用 instructions）。';

    // 1. qq_tts_speak
    disposers.push(
      tools.register(
        defineTool({
          name: 'qq_tts_speak',
          timeoutMs: rt.effectiveToolTimeoutMs,
          description: ttsToolDescription,
          parameters: {
            text: {
              type: 'string',
              required: true,
              description:
                rt.ttsBackend === 'fish'
                  ? '要合成的纯口语文本（去掉 Markdown、颜文字和中文括号动作；可穿插 Fish S3 内联情绪标签；建议 1-3 句，最多 400 字）。'
                  : '要合成的纯口语文本（去掉 Markdown、颜文字和括号动作描写；建议 1-3 句，最多 400 字）。',
            },
            voice: {
              type: 'string',
              description: voiceParamDesc,
            },
            instructions: {
              type: 'string',
              description:
                rt.ttsBackend === 'fish'
                  ? '仅 local 模式使用；Fish 模式下请用 voice 选音色、用 text 内联标签控情绪。'
                  : '声音风格与情绪描述（local 模式使用）。',
            },
            speed: {
              type: 'number',
              description: '语速（0.7 到 1.4，默认 1.0）。',
            },
          },
          output: {
            schema: { type: 'string' },
            render: (_args, value) => [{ type: 'text', text: value }],
          },
          async execute(args) {
            const live = controller.getRuntime();
            return await executeTtsSpeak(ctx, live, args, {
              ...deps,
              logger: controller.logger,
            });
          },
        }),
      ),
    );

    // 2. qq_fetch_comfy_image
    disposers.push(
      tools.register(
        defineTool({
          name: 'qq_fetch_comfy_image',
          timeoutMs: 60000,
          description:
            `在 comfyui_workflow 生成图片成功后，使用本工具从本机 ComfyUI 拉取图片并按日期归档到 ${rt.generatedImageDir}，然后把返回的文件路径传给 qq_send_image 发送到 QQ（严禁自己拼 ComfyUI 硬盘路径或把 /comfyui/media 链接发到 QQ）。`,
          parameters: {
            filename: {
              type: 'string',
              required: true,
              description: 'ComfyUI 生成结果里的文件名，或结果里的本机 media URL。',
            },
            subfolder: {
              type: 'string',
              description: 'ComfyUI 生成结果里的 subfolder 子目录名（若 filename 为完整 URL 可省略）。',
            },
            label: {
              type: 'string',
              description: '可选简短中文标签（用于可读归档命名）。',
            },
          },
          output: {
            schema: { type: 'string' },
            render: (_args, value) => [{ type: 'text', text: value }],
          },
          async execute(args) {
            const live = controller.getRuntime();
            const res = await fetchComfyImage(live, args, {
              fetchFn: deps.fetchFn ?? fetch,
              now: deps.now,
            });
            return res.text;
          },
        }),
      ),
    );

    // 3. qq_save_sticker
    disposers.push(
      tools.register(
        defineTool({
          name: 'qq_save_sticker',
          timeoutMs: 15000,
          description:
            `把用户发来的图片正式收藏为表情包。自动按二进制魔数识别真实格式并补齐 .png/.jpg/.gif/.webp 后缀，以可读中文名存入工作区 表情包/ 目录并原子登记进 表情包收藏.json。收藏后可用 qq_list_stickers 查看、用 qq_send_sticker 发送。`,
          parameters: {
            path: {
              type: 'string',
              description: '收到的图片文件路径（仅限入站缓存、生成图缓存、工作区、memes 或 DSH attachments 目录；留空则自动选取最新一张收到的图片）。',
            },
            summary: {
              type: 'string',
              required: true,
              description: '给这张表情包起的简短中文名称/情绪描述（例如 "无语盯"、"偷看"、"求求了"），之后用 qq_send_sticker 按此名称发送。',
            },
            tags: {
              type: 'string',
              description: '可选逗号分隔标签（例如 "无语,猫咪,吐槽"），便于 qq_list_stickers / qq_send_sticker 检索。',
            },
          },
          output: {
            schema: { type: 'string' },
            render: (_args, value) => [{ type: 'text', text: value }],
          },
          async execute(args) {
            const live = controller.getRuntime();
            const res = await saveSticker(live, args, { now: deps.now });
            return res.text;
          },
        }),
      ),
    );

    // 4. qq_list_stickers
    disposers.push(
      tools.register(
        defineTool({
          name: 'qq_list_stickers',
          timeoutMs: 10000,
          description:
            '列出表情包收藏库中已收藏的表情包名称、标签、文件名与文件可用状态，支持按关键词或标签筛选。准备发送收藏表情包前可用本工具查看准确名称，再调用 qq_send_sticker 发送。',
          parameters: {
            query: {
              type: 'string',
              description: '可选关键词筛选（匹配名称、标签或文件名）。',
            },
            tag: {
              type: 'string',
              description: '可选标签筛选。',
            },
          },
          output: {
            schema: { type: 'string' },
            render: (_args, value) => [{ type: 'text', text: value }],
          },
          async execute(args) {
            const live = controller.getRuntime();
            const res = await listStickers(live.stickerWorkspaceDir, {
              query: args?.query,
              tag: args?.tag,
            });
            if (res.total === 0) {
              return args?.query || args?.tag
                ? `未找到匹配条件的已收藏表情包（筛选：query="${args?.query ?? ''}", tag="${args?.tag ?? ''}"）。`
                : '当前表情包收藏库为空，尚未收藏任何表情包。';
            }
            const lines = [
              `已收藏表情包共 ${res.total} 张（可用 ${res.existing}，缺失 ${res.missing}）：`,
              ...res.stickers.map((s, i) => {
                const tagsText = s.tags.length > 0 ? ` [${s.tags.join(', ')}]` : '';
                const statusText = s.exists ? '' : s.needsHeal ? ' (路径待自愈)' : ' (文件缺失)';
                return `${i + 1}. ${s.name}${tagsText} — ${s.filename}${statusText}`;
              }),
              '提示：调用 qq_send_sticker(name="精确名称") 即可发送对应表情包。',
            ];
            return lines.join('\n');
          },
        }),
      ),
    );

    // 5. qq_send_sticker
    disposers.push(
      tools.register(
        defineTool({
          name: 'qq_send_sticker',
          timeoutMs: 20000,
          description:
            '按名称或关键词发送已收藏的表情包到当前 QQ 会话（底层经可选 yunxiQq 服务发送并复用发图限流）。查找顺序：先精确名称匹配 → 再唯一子串/标签匹配 → 命中多个候选时返回候选清单由你择一确认（绝不盲发）→ 无匹配时提示用 qq_list_stickers 查看。',
          parameters: {
            name: {
              type: 'string',
              required: true,
              description: '要发送的表情包名称或关键词（建议传 qq_list_stickers 中的精确名称）。',
            },
            target: {
              type: 'string',
              description: '可选发送目标（留空默认发往当前活跃 QQ 会话）。',
            },
          },
          output: {
            schema: { type: 'string' },
            render: (_args, value) => [{ type: 'text', text: value }],
          },
          async execute(args, exec) {
            const live = controller.getRuntime();
            const res = await sendSticker(live, args, {
              yunxiQq: controller.getYunxiQq(),
              exec,
            });
            return res.text;
          },
        }),
      ),
    );

    // 6. qq_compile_moss_layout
    disposers.push(
      tools.register(
        defineTool({
          name: 'qq_compile_moss_layout',
          timeoutMs: 10000,
          description:
            '把可读的 MOSS Layout 绝对像素草稿 JSON（width/height 为 16 的倍数，bbox_coord_space="abs"，bbox_format="xyxy"）校验并编译为 MossYume 可直接使用的单行中心化 JSON（abs_centralized/yxyx）。凡需海报、多格漫画或精准画面文字排版，必须调用本工具编译，严禁手算坐标；编译结果送入 MossYume 时严禁加任何质量词前缀，且必须传相同的 width 与 height。',
          parameters: {
            draft_json: {
              type: 'string',
              required: true,
              description:
                '完整的 Layout 草稿 JSON 字符串（含 width, height, bbox_coord_space:"abs", bbox_format:"xyxy", summary, items）。',
            },
          },
          output: {
            schema: { type: 'string' },
            render: (_args, value) => [{ type: 'text', text: value }],
          },
          async execute(args) {
            const out = compileMossLayout(args?.draft_json);
            if (out.mode === 'caption') {
              return `校验通过（Caption 模式）：\n${out.prompt}`;
            }
            return (
              `MOSS Layout 编译成功（元素数：${out.itemCount}，画布：${out.width}x${out.height}）。\n` +
              `出图时请把下面这整行原样作为 MossYume 的「正向提示词」（严禁加任何前缀），并显式传 width=${out.width}, height=${out.height}：\n` +
              `${out.prompt}`
            );
          },
        }),
      ),
    );

    // 7. qq_tag_image
    disposers.push(
      tools.register(
        defineTool({
          name: 'qq_tag_image',
          timeoutMs: 120000,
          description:
            '对用户发来的参考图运行本机 GPU 打标器（pixai_tagger，无 Shell execFile），获取带置信度的 character 角色候选与 general 服饰/外貌标签锚点，并自动探测原图分辨率与推荐三档画幅（竖 1024x1536 / 横 1536x1024 / 方 1024x1024）。仅允许读取机器人缓存/附件目录内的图片；不传 path 时自动选取最近一张收到的图片。',
          parameters: {
            path: {
              type: 'string',
              description: '参考图本地路径（留空则自动选取入站缓存/附件目录下最新一张图片）。',
            },
            general: {
              type: 'number',
              description: 'general 标签置信度阈值（默认 0.17，范围 0.05~0.95）。',
            },
            character: {
              type: 'number',
              description: 'character 角色置信度阈值（默认 0.27，范围 0.05~0.95）。',
            },
            top: {
              type: 'number',
              description: '最多返回前 N 个高分 general 标签（默认 0 表示不截断）。',
            },
          },
          output: {
            schema: { type: 'string' },
            render: (_args, value) => [{ type: 'text', text: value }],
          },
          async execute(args) {
            const live = controller.getRuntime();
            const allowedSources = buildAllowedStickerSources(live);
            let srcPath = String(args?.path ?? '').trim();

            if (srcPath) {
              if (!isUnderAllowedRoots(srcPath, allowedSources)) {
                throw new Error('qq_tag_image: 安全拦截——仅允许对机器人缓存/工作区/附件目录内的图片打标');
              }
              if (!existsSync(srcPath)) {
                throw new Error(`qq_tag_image: 找不到图片文件 ${srcPath}`);
              }
            } else {
              const searchDirs = [
                live.inboundImageCacheDir,
                live.dshHome ? join(live.dshHome, 'attachments') : '',
              ].filter(Boolean);
              const candidates = [];
              for (const dir of searchDirs) {
                candidates.push(...(await listFilesRecursive(dir, STICKER_IMAGE_EXTS)));
              }
              candidates.sort((a, b) => b.mtime - a.mtime);
              if (candidates.length === 0) {
                throw new Error(
                  `qq_tag_image: 未传入 path，且入站图片目录 (${live.inboundImageCacheDir}) 与附件目录下暂无可打标图片`,
                );
              }
              srcPath = candidates[0].full;
            }

            const { record, dims, recommended } = await runSandboxedTagger({
              imagePath: srcPath,
              pythonPath: live.taggerPythonPath,
              scriptPath: live.taggerScriptPath,
              general: args?.general ?? 0.17,
              character: args?.character ?? 0.27,
              top: args?.top ?? 0,
              ...(deps.execFn ? { execFn: deps.execFn } : {}),
            });

            const chars = Object.entries(record.character ?? {}).sort((a, b) => Number(b[1]) - Number(a[1]));
            const gens = Object.entries(record.general ?? {}).sort((a, b) => Number(b[1]) - Number(a[1]));
            const perf = record.performance ?? {};

            const charLine =
              chars.length > 0
                ? chars.map(([k, v]) => `${k} (${Number(v).toFixed(2)})`).join(', ')
                : '（无角色候选——请按原创角色处理，严禁凭眼力瞎猜动漫角色名）';
            const genLine =
              gens.length > 0
                ? gens.map(([k, v]) => `${k} (${Number(v).toFixed(2)})`).join(', ')
                : '（无）';
            const sizeLine = dims
              ? `原图尺寸：${dims.width}x${dims.height} → 推荐 MossYume 画幅：${recommended.width}x${recommended.height}（${recommended.orientation}）`
              : `未能读取原图宽高 → 默认推荐画幅：${recommended.width}x${recommended.height}`;

            return [
              `参考图打标完成：${srcPath}`,
              sizeLine,
              `设备：${record.device ?? 'auto'} / ${record.precision ?? 'bf16'}${perf.gpu_seconds ? `，耗时 ${Number(perf.gpu_seconds).toFixed(2)}s` : ''}`,
              `[character 角色候选 (${chars.length})] ${charLine}`,
              `[general 标签锚点 (${gens.length})] ${genLine}`,
              '[下一步] 请结合原图剔除明显视觉误报、保留独立属性轴：走 MossYume 时揉成连贯散文 Caption；走 Anima 时排入 7 槽位 + 末尾连贯 NL 并用 qq_validate_anima_prompt 校验。',
            ].join('\n');
          },
        }),
      ),
    );

    // 8. qq_validate_anima_prompt
    disposers.push(
      tools.register(
        defineTool({
          name: 'qq_validate_anima_prompt',
          timeoutMs: 35000,
          description:
            '校验 Anima 路线提示词的规格化格式（全小写/空格/去重/上位词折叠）、槽位冲突、禁用词与 512 T5-token 预算（纯 CPU，无 Shell execFile）。调用 Chosen Irises Moody 或 Anima 2.9B RealSkin 前，用本工具校验正文；扩写长稿可传 no_token_limit=true。',
          parameters: {
            tags: {
              type: 'string',
              required: true,
              description: '逗号分隔的 Anima 规格化 tag 串（已按 7 槽位排序，不含质量词与负面词）。',
            },
            nl: {
              type: 'string',
              description: '末尾连贯英文自然语言段（或扩写长稿正文），每句以英文句号结尾。',
            },
            no_token_limit: {
              type: 'boolean',
              description: '是否跳过 512 token 上限判定（仅扩写长稿传 true，常规传 false）。',
            },
          },
          output: {
            schema: { type: 'string' },
            render: (_args, value) => [{ type: 'text', text: value }],
          },
          async execute(args) {
            const live = controller.getRuntime();
            const { ok, result } = await runSandboxedAnimaValidator({
              tags: args?.tags ?? '',
              nl: args?.nl ?? '',
              noTokenLimit: Boolean(args?.no_token_limit),
              pythonPath: live.taggerPythonPath,
              scriptPath: live.validatorScriptPath,
              tempDir: live.tempDir,
              ...(deps.execFn ? { execFn: deps.execFn } : {}),
            });

            const tok = result.tokens ?? {};
            const lines = [
              ok ? 'Anima 校验通过（退出码 0）。' : 'Anima 校验未通过（请先修正下列问题再重验）：',
              `Token 计数：${tok.count ?? '?'} / ${tok.limit ?? 512}（${tok.method ?? 'unknown'}${tok.limit_enforced === false ? '，扩写模式不限长' : `，tag 层占 ${tok.tag_layer_only ?? '?'}`}${tok.over_by > 0 ? `，超出 ${tok.over_by}` : ''}）`,
            ];
            if (Array.isArray(result.conflicts) && result.conflicts.length > 0) {
              lines.push(
                '槽位冲突（需对照原图或需求保留其一）：\n' +
                  result.conflicts.map((c) => `  - ${c.slot}: ${(c.candidates ?? []).join(' | ')}`).join('\n'),
              );
            }
            if (Array.isArray(result.problems) && result.problems.length > 0) {
              lines.push('待修正问题：\n' + result.problems.map((p) => `  - ${p}`).join('\n'));
            }
            if (result.final_text) {
              lines.push(`规范化结果预览：\n${result.final_text}`);
            }
            return lines.join('\n');
          },
        }),
      ),
    );

    registerCount += 1;
    controller.logger?.info?.(
      `[yunxi-qq-media] registered 8 tools (#${registerCount}): backend=${rt.ttsBackend}, ` +
        `voices=[${rt.fishVoices.map((v) => v.name).join(',')}], keyEnv=${rt.fishApiKeyEnv}`,
    );
    return registerCount;
  }

  function reregisterTools() {
    const tools = ctx?.tools ?? ctx?.reflect?.get?.('tools') ?? ctx?.get?.('tools');
    if (tools) {
      return registerWith(tools);
    }
    return registerCount;
  }

  function getRegisterCount() {
    return registerCount;
  }

  return {
    registerWith,
    reregisterTools,
    unregisterAll,
    getRegisterCount,
  };
}
