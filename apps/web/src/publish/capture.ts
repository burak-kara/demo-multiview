/**
 * Copyright 2026 The MOQtail Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { LADDERS } from './config'

/** A video `MediaStreamTrack`; the TypeScript DOM library has no `MediaStreamVideoTrack`. */
export type MediaStreamVideoTrack = MediaStreamTrack

declare global {
  /**
   * The mediacapture-transform processor, which a page can use in Chrome. The TypeScript DOM
   * library does not have it; its worker library has it, but without the required `track` member
   * and with `readable` typed as `ReadableStream<any>`.
   */
  class MediaStreamTrackProcessor {
    constructor(init: { track: MediaStreamVideoTrack })
    readonly readable: ReadableStream<VideoFrame>
  }
}

/** The size of the camera ladder's largest rendition: capture is asked for it. */
const CAMERA_WIDTH = Math.max(...LADDERS.camera.renditions.map((r) => r.width))
const CAMERA_HEIGHT = Math.max(...LADDERS.camera.renditions.map((r) => r.height))

/**
 * A camera at the camera ladder's top size and frame rate (1280×720, 30 fps) when it can;
 * `deviceId` picks the camera, else the browser does.
 */
export function captureCamera(deviceId: string | undefined): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    video: {
      ...(deviceId !== undefined && { deviceId }),
      width: { ideal: CAMERA_WIDTH },
      height: { ideal: CAMERA_HEIGHT },
      frameRate: { ideal: LADDERS.camera.framerate },
    },
    audio: false,
  })
}

/**
 * A screen, window or tab that the visitor picks, at the screen ladder's frame rate (30 fps).
 * Call it in a click handler before any `await`: it needs the click's user activation.
 */
export function captureScreen(): Promise<MediaStream> {
  return navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: LADDERS.screen.framerate } },
    audio: false,
  })
}

/**
 * The frames of `track` as a stream that can be transferred to the publish worker. Chrome lets
 * the page's `MediaStreamTrackProcessor.readable` be transferred, but not the track itself.
 */
export function videoFrames(track: MediaStreamVideoTrack): ReadableStream<VideoFrame> {
  return new MediaStreamTrackProcessor({ track }).readable
}

/** The cameras of this device. Their labels are empty until the visitor allowed a camera once. */
export async function listCameras(): Promise<{ deviceId: string; label: string }[]> {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.filter((d) => d.kind === 'videoinput').map(({ deviceId, label }) => ({ deviceId, label }))
}
