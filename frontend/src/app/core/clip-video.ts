import type { SceneClip } from './models';

/** Turn the local JPEG timeline into a playable movie without uploading player metadata. */
export async function clipVideo(clip: SceneClip): Promise<File> {
  const { Output, WebMOutputFormat, Mp4OutputFormat, BufferTarget, CanvasSource, canEncodeVideo } =
    await import('mediabunny');
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(clip.width / 2) * 2;
  canvas.height = Math.ceil(clip.height / 2) * 2;
  const context = canvas.getContext('2d')!;
  const mp4 = await canEncodeVideo('avc', {
    width: canvas.width,
    height: canvas.height,
    bitrate: 1200000,
  });
  const target = new BufferTarget();
  const output = new Output({
    format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(),
    target,
  });
  const source = new CanvasSource(canvas, { codec: mp4 ? 'avc' : 'vp8', bitrate: 1200000 });
  output.addVideoTrack(source);
  await output.start();
  try {
    for (const [i, blob] of clip.frames.entries()) {
      const frame = await createImageBitmap(blob);
      context.drawImage(frame, 0, 0, canvas.width, canvas.height);
      frame.close();
      const time = clip.times[i]!;
      await source.add(time - clip.times[0]!, (clip.times[i + 1] ?? time + 0.1) - time);
    }
    await output.finalize();
  } catch (error) {
    await output.cancel();
    throw error;
  }
  const ext = mp4 ? 'mp4' : 'webm';
  return new File([target.buffer!], clip.id + '.' + ext, { type: 'video/' + ext });
}
