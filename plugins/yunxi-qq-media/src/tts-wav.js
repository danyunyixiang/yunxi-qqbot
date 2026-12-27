/**
 * Parse RIFF/WAVE header chunks (`fmt ` and `data`) from a WAV buffer.
 */
function parseWavHeader(wavBuf) {
  let offset = 12;
  let audioFormat = 0;
  let numChannels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= wavBuf.length) {
    const chunkId = wavBuf.subarray(offset, offset + 4).toString('ascii');
    const chunkSize = wavBuf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    if (chunkId === 'fmt ' && bodyStart + 16 <= wavBuf.length) {
      audioFormat = wavBuf.readUInt16LE(bodyStart);
      numChannels = wavBuf.readUInt16LE(bodyStart + 2);
      sampleRate = wavBuf.readUInt32LE(bodyStart + 4);
      bitsPerSample = wavBuf.readUInt16LE(bodyStart + 14);
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, wavBuf.length - bodyStart);
      if (chunkSize === 0xffffffff || dataSize <= 0) {
        dataSize = wavBuf.length - bodyStart;
      }
      break;
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  return { audioFormat, numChannels, sampleRate, bitsPerSample, dataOffset, dataSize };
}

/**
 * Pure Node.js zero-dependency WAV loudness normalization (Gated-RMS + tanh soft limiter).
 * Processes standard 16-bit PCM WAV; non-standard or silent audio safely returned unchanged.
 */
export function normalizeWavLoudness(wavBuf, targetRmsDb = -17) {
  try {
    if (!Buffer.isBuffer(wavBuf) || wavBuf.length < 44) {
      return { buf: wavBuf, applied: false, reason: 'too-small' };
    }
    if (
      wavBuf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      wavBuf.subarray(8, 12).toString('ascii') !== 'WAVE'
    ) {
      return { buf: wavBuf, applied: false, reason: 'not-wav' };
    }

    const { audioFormat, numChannels, sampleRate, bitsPerSample, dataOffset, dataSize } =
      parseWavHeader(wavBuf);

    if (audioFormat !== 1 || bitsPerSample !== 16 || dataOffset < 0 || dataSize < 64) {
      return { buf: wavBuf, applied: false, reason: `unsupported-fmt(${audioFormat}/${bitsPerSample})` };
    }

    const sampleCount = Math.floor(dataSize / 2);
    if (sampleCount < 160) {
      return { buf: wavBuf, applied: false, reason: 'too-short' };
    }

    const winSamples = Math.max(160, Math.floor(sampleRate * numChannels * 0.05));
    const frameEnergies = [];
    let globalSumSq = 0;

    for (let i = 0; i < sampleCount; i += winSamples) {
      const end = Math.min(sampleCount, i + winSamples);
      let sumSq = 0;
      for (let j = i; j < end; j += 1) {
        const s = wavBuf.readInt16LE(dataOffset + j * 2) / 32768;
        sumSq += s * s;
      }
      const meanSq = sumSq / (end - i);
      globalSumSq += sumSq;
      frameEnergies.push(meanSq);
    }

    const globalRms = Math.sqrt(globalSumSq / sampleCount);
    if (globalRms < 1e-5) {
      return { buf: wavBuf, applied: false, reason: 'silent' };
    }

    const absGateSq = Math.pow(10, -48 / 10);
    const relGateSq = (globalSumSq / sampleCount) * Math.pow(10, -18 / 10);
    const gateSq = Math.max(absGateSq, relGateSq);

    let activeSumSq = 0;
    let activeFrames = 0;
    for (const e of frameEnergies) {
      if (e >= gateSq) {
        activeSumSq += e;
        activeFrames += 1;
      }
    }
    const activeRms = activeFrames > 0 ? Math.sqrt(activeSumSq / activeFrames) : globalRms;
    const beforeDb = 20 * Math.log10(Math.max(activeRms, 1e-6));

    const clampedTarget = Math.min(-10, Math.max(-28, Number(targetRmsDb) || -17));
    const rawGainDb = clampedTarget - beforeDb;
    const appliedGainDb = Math.min(18, Math.max(-18, rawGainDb));
    const linearGain = Math.pow(10, appliedGainDb / 20);

    const out = Buffer.from(wavBuf);
    out.writeUInt32LE(Math.max(0, out.length - 8), 4);
    out.writeUInt32LE(dataSize, dataOffset - 4);
    const knee = 0.85;
    const ceiling = 0.96;
    const headroom = ceiling - knee;

    let afterActiveSumSq = 0;
    let peakAfter = 0;
    for (let i = 0; i < sampleCount; i += 1) {
      let x = (wavBuf.readInt16LE(dataOffset + i * 2) / 32768) * linearGain;
      const ax = Math.abs(x);
      if (ax > knee) {
        const compressed = knee + headroom * Math.tanh((ax - knee) / headroom);
        x = x >= 0 ? compressed : -compressed;
      }
      if (Math.abs(x) > peakAfter) peakAfter = Math.abs(x);
      const pcm = Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
      out.writeInt16LE(pcm, dataOffset + i * 2);
    }

    let afterFrames = 0;
    for (let i = 0; i < sampleCount; i += winSamples) {
      const end = Math.min(sampleCount, i + winSamples);
      let sumSq = 0;
      for (let j = i; j < end; j += 1) {
        const s = out.readInt16LE(dataOffset + j * 2) / 32768;
        sumSq += s * s;
      }
      const meanSq = sumSq / (end - i);
      if (meanSq >= absGateSq) {
        afterActiveSumSq += meanSq;
        afterFrames += 1;
      }
    }
    const afterDb =
      afterFrames > 0
        ? 20 * Math.log10(Math.max(Math.sqrt(afterActiveSumSq / afterFrames), 1e-6))
        : clampedTarget;

    return {
      buf: out,
      applied: true,
      beforeDb: Number(beforeDb.toFixed(1)),
      afterDb: Number(afterDb.toFixed(1)),
      gainDb: Number(appliedGainDb.toFixed(1)),
      peakAfter: Number(peakAfter.toFixed(3)),
    };
  } catch (err) {
    return { buf: wavBuf, applied: false, reason: String(err?.message ?? err) };
  }
}
