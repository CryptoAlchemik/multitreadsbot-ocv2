const WAV_HEADER_SIZE = 44;

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  durationSec: number;
  dataOffset: number;
  dataLength: number;
}

/**
 * Parses RIFF/WAVE header chunk metadata to find format and audio data range.
 */
export function parseWavInfo(wav: Buffer): WavInfo {
  if (wav.length < 12) {
    throw new Error("Invalid WAV audio: buffer too small");
  }

  if (
    wav.subarray(0, 4).toString("ascii") !== "RIFF" ||
    wav.subarray(8, 12).toString("ascii") !== "WAVE"
  ) {
    throw new Error("Invalid WAV audio: missing RIFF/WAVE header");
  }

  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataLength = 0;

  while (offset + 8 <= wav.length) {
    const chunkId = wav.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = wav.readUInt32LE(offset + 4);
    const chunkDataOffset = offset + 8;

    if (chunkId === "fmt ") {
      if (chunkSize < 16 || chunkDataOffset + 16 > wav.length) {
        throw new Error("Invalid WAV: corrupted fmt chunk");
      }
      channels = wav.readUInt16LE(chunkDataOffset + 2);
      sampleRate = wav.readUInt32LE(chunkDataOffset + 4);
      bitsPerSample = wav.readUInt16LE(chunkDataOffset + 14);
    } else if (chunkId === "data") {
      dataOffset = chunkDataOffset;
      dataLength = Math.min(chunkSize, Math.max(0, wav.length - dataOffset));
    }

    offset = chunkDataOffset + chunkSize + (chunkSize % 2);
  }

  if (sampleRate === 0 || channels === 0 || bitsPerSample === 0) {
    throw new Error("Invalid WAV: missing or incomplete fmt chunk");
  }
  if (dataOffset === -1) {
    throw new Error("Invalid WAV: missing data chunk");
  }

  const bytesPerSecond = sampleRate * channels * (bitsPerSample / 8);
  const durationSec = bytesPerSecond > 0 ? dataLength / bytesPerSecond : 0;

  return {
    sampleRate,
    channels,
    bitsPerSample,
    durationSec,
    dataOffset,
    dataLength,
  };
}

/**
 * Wraps raw 16-bit mono little-endian PCM in a 44-byte RIFF/WAVE header.
 *
 * @param pcm - Raw PCM samples
 * @param sampleRate - Sample rate in Hz
 * @returns WAV file bytes
 */
export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const channels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const header = Buffer.alloc(WAV_HEADER_SIZE);

  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(WAV_HEADER_SIZE - 8 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * bytesPerSample, 28);
  header.writeUInt16LE(channels * bytesPerSample, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
}
