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

import { MOQtailClient } from 'moqtail/client'
import { requestOk, Tuple } from 'moqtail/model'
import { expect, test } from 'vitest'
import { SourceDirectory, type DirectoryClient } from './discovery'
import { FakeClient } from './testing'

/** Typecheck: the real client satisfies the structural subset. */
const _realClient = (client: MOQtailClient): DirectoryClient => client
void _realClient

const newDirectory = () => new SourceDirectory(Tuple.fromUtf8Path('multiview'))

test('attach sends SUBSCRIBE_NAMESPACE on the prefix', async () => {
  const client = new FakeClient()
  await newDirectory().attach(client)
  expect(client.namespacePrefixes).toEqual(['/multiview'])
})

test('NAMESPACE adds a source and NAMESPACE_DONE removes it', async () => {
  const client = new FakeClient()
  const directory = newDirectory()
  await directory.attach(client)
  client.announce('multiview', 'cam-2')
  client.announce('multiview', 'cam-1')
  expect(directory.sources).toEqual(['cam-1', 'cam-2'])
  client.withdraw('multiview', 'cam-1')
  expect(directory.sources).toEqual(['cam-2'])
})

test('change carries the sorted list', async () => {
  const client = new FakeClient()
  const directory = newDirectory()
  await directory.attach(client)
  const seen: (readonly string[])[] = []
  directory.on('change', (sources) => seen.push(sources))
  client.announce('multiview', 'cam-2')
  client.announce('multiview', 'cam-1')
  client.announce('multiview', 'cam-1')
  expect(seen).toEqual([['cam-2'], ['cam-1', 'cam-2']])
})

test('attach emits reset with an empty list', async () => {
  const client = new FakeClient()
  const directory = newDirectory()
  const seen: [readonly string[], string][] = []
  directory.on('change', (sources, cause) => seen.push([sources, cause]))
  await directory.attach(client)
  client.announce('multiview', 'cam-1')
  expect(seen).toEqual([
    [[], 'reset'],
    [['cam-1'], 'update'],
  ])
})

test('another prefix is ignored', async () => {
  const client = new FakeClient()
  const directory = newDirectory()
  await directory.attach(client)
  client.announce('other', 'x')
  expect(directory.sources).toEqual([])
})

test('attaching the same client again sends nothing more', async () => {
  const client = new FakeClient()
  const directory = newDirectory()
  await directory.attach(client)
  client.announce('multiview', 'cam-1')
  await directory.attach(client)
  expect(client.namespacePrefixes).toEqual(['/multiview'])
  expect(client.cancelCount).toBe(0)
  expect(directory.sources).toEqual(['cam-1'])
})

test('re-attach moves to the new client and ignores the old one', async () => {
  const a = new FakeClient()
  const b = new FakeClient()
  const directory = newDirectory()
  await directory.attach(a)
  a.announce('multiview', 'cam-1')
  await directory.attach(b)
  expect(b.namespacePrefixes).toEqual(['/multiview'])
  expect(a.cancelCount).toBe(1)
  expect(directory.sources).toEqual([])
  a.announce('multiview', 'cam-9')
  expect(directory.sources).toEqual([])
  b.announce('multiview', 'cam-1')
  expect(directory.sources).toEqual(['cam-1'])
})

test('detach stops listening and cancels the subscription', async () => {
  const client = new FakeClient()
  const directory = newDirectory()
  await directory.attach(client)
  await directory.detach()
  client.announce('multiview', 'cam-1')
  expect(directory.sources).toEqual([])
  expect(client.cancelCount).toBe(1)
})

test('a failing cancel does not throw', async () => {
  const a = new FakeClient()
  a.subscribeNamespace = () =>
    Promise.resolve({ response: requestOk(), cancel: () => Promise.reject(new Error('closed')) })
  const directory = newDirectory()
  await directory.attach(a)
  await expect(directory.attach(new FakeClient())).resolves.toBeUndefined()
  await expect(directory.detach()).resolves.toBeUndefined()
})

test('a REQUEST_ERROR leaves the list empty without throwing', async () => {
  const client = new FakeClient()
  client.namespaceReply = 'requestError'
  const directory = newDirectory()
  await expect(directory.attach(client)).resolves.toBeUndefined()
  expect(directory.sources).toEqual([])
})

test('a detach while a re-attach ends the old subscription leaves no subscription', async () => {
  const directory = newDirectory()
  const a = new FakeClient()
  const b = new FakeClient()
  await directory.attach(a)
  const attaching = directory.attach(b)
  await directory.detach()
  await attaching
  expect(a.cancelCount).toBe(1)
  expect(b.cancelCount).toBe(b.namespacePrefixes.length)
})
