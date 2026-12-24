import type {FrameData} from './color';

/** The current picture in its original resolution. */
export interface Detail {
  width: number;
  height: number;
  /** Pixels of a part that lies inside the picture. */
  cut(x: number, y: number, width: number, height: number): FrameData;
}

/** Reads only the parts asked for back from the graphics memory. */
export function detailOf(picture: ImageBitmap | OffscreenCanvas): Detail {
  return {
    width: picture.width,
    height: picture.height,
    cut(x, y, width, height) {
      const context = new OffscreenCanvas(width, height).getContext('2d', {
        willReadFrequently: true,
      })!;
      context.drawImage(picture, x, y, width, height, 0, 0, width, height);
      return context.getImageData(0, 0, width, height);
    },
  };
}
