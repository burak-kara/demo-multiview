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

import { expect, test } from 'vitest'
import { FIT, fitRect } from './fit'

test('fitRect cover: a 4:3 source is cropped top and bottom to 16:9', () => {
  expect(fitRect(640, 480, 1280, 720, 'cover')).toEqual({
    sx: 0,
    sy: 60,
    sw: 640,
    sh: 360,
    dx: 0,
    dy: 0,
    dw: 1280,
    dh: 720,
  })
})

test('fitRect contain: a 16:10 screen is pillarboxed in 16:9', () => {
  expect(fitRect(1440, 900, 1280, 720, 'contain')).toEqual({
    sx: 0,
    sy: 0,
    sw: 1440,
    sh: 900,
    dx: 64,
    dy: 0,
    dw: 1152,
    dh: 720,
  })
})

test('fitRect cover: a portrait source keeps its centre band', () => {
  expect(fitRect(720, 1280, 1280, 720, 'cover')).toMatchObject({ sw: 720, sh: 405, sy: 437.5 })
})

test('fitRect: a 16:9 source fills the canvas in both modes', () => {
  const full = { sx: 0, sy: 0, sw: 1920, sh: 1080, dx: 0, dy: 0, dw: 1280, dh: 720 }
  expect(fitRect(1920, 1080, 1280, 720, 'cover')).toEqual(full)
  expect(fitRect(1920, 1080, 1280, 720, 'contain')).toEqual(full)
})

test('FIT: camera and test cover, screen contain', () => {
  expect(FIT).toEqual({ camera: 'cover', screen: 'contain', test: 'cover' })
})
