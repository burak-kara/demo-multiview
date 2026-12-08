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
import { FullTrackName, GroupOrder, requestOk, Tuple } from 'moqtail/model'
import { expect, expectTypeOf, test } from 'vitest'
import { SourceDirectory, type DirectoryClient } from './discovery'
import { FakeClient, settle } from './testing'

/** Typecheck: the real client satisfies the structural subset. */
expectTypeOf<MOQtailClient>().toExtend<DirectoryClient>()

const newDirectory = () => new SourceDirectory(Tuple.fromUtf8Path('multiview'), 'catalog')

test('attach sends SUBSCRIBE_NAMESPACE on the prefix', async () => {
  const client = new FakeClient()
  await newDirectory().attach(client)
  expect(client.namespacePrefixes).toEqual(['/multiview'])
})

test('NAMESPACE adds a source and NAMESPACE_DONE removes it', async () => {
  const client = new FakeClient()
  const directory = newDirectory()
  await directory.attach(client)
  await client.announce('multiview', 'cam-2')
  await client.announce('multiview', 'cam-1')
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
  await client.announce('multiview', 'cam-2')
  await client.announce('multiview', 'cam-1')
  await client.announce('multiview', 'cam-1')
  expect(seen).toEqual([['cam-2'], ['cam-1', 'cam-2']])
})

test('attach emits reset with an empty list', async () => {
  const client = new FakeClient()
  const directory = newDirectory()
  const seen: [readonly string[], string][] = []
  directory.on('change', (sources, cause) => seen.push([sources, cause]))
  await directory.attach(client)
  await client.announce('multiview', 'cam-1')
  expect(seen).toEqual([
    [[], 'reset'],
    [['cam-1'], 'update'],
  ])
})

test('another prefix is ignored', async () => {
  const client = new FakeClient()
  const directory = newDirectory()
  await directory.attach(client)
  await client.announce('other', 'x')
  expect(directory.sources).toEqual([])
})

test('attaching the same client again sends nothing more', async () => {
  const client = new FakeClient()
  const directory = newDirectory()
  await directory.attach(client)
  await client.announce('multiview', 'cam-1')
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
  await a.announce('multiview', 'cam-1')
  await directory.attach(b)
  expect(b.namespacePrefixes).toEqual(['/multiview'])
  expect(a.cancelCount).toBe(1)
  expect(directory.sources).toEqual([])
  await a.announce('multiview', 'cam-9')
  expect(directory.sources).toEqual([])
  await b.announce('multiview', 'cam-1')
  expect(directory.sources).toEqual(['cam-1'])
})

test('detach stops listening and cancels the subscription', async () => {
  const client = new FakeClient()
  const directory = newDirectory()
  await directory.attach(client)
  await directory.detach()
  await client.announce('multiview', 'cam-1')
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

test('a NAMESPACE is listed once its catalog check is accepted, and the check ends', async () => {
  const client = new FakeClient()
  client.holdChecks = true
  const directory = newDirectory()
  await directory.attach(client)
  await client.announce('multiview', 'cam-1')
  expect(directory.sources).toEqual([])
  const [check] = client.checks
  expect(check?.args).toMatchObject({ forward: false, priority: 255, groupOrder: GroupOrder.Original })
  expect(check?.args.fullTrackName.toString()).toBe(
    FullTrackName.tryNew(Tuple.fromUtf8Path('multiview/cam-1'), 'catalog').toString(),
  )
  check?.answer('ok')
  await settle()
  expect(directory.sources).toEqual(['cam-1'])
  expect(client.unsubscribed).toEqual([1000n])
})

test('a NAMESPACE whose catalog does not exist is not listed', async () => {
  const client = new FakeClient()
  client.retired.add('/multiview/stale')
  const directory = newDirectory()
  const seen: (readonly string[])[] = []
  await directory.attach(client)
  directory.on('change', (sources) => seen.push(sources))
  await client.announce('multiview', 'stale')
  await client.announce('multiview', 'cam-1')
  expect(directory.sources).toEqual(['cam-1'])
  expect(seen).toEqual([['cam-1']])
  expect(client.unsubscribed).toEqual([1001n])
})

test('a check that throws leaves the source out', async () => {
  const client = new FakeClient()
  client.holdChecks = true
  const directory = newDirectory()
  await directory.attach(client)
  await client.announce('multiview', 'cam-1')
  client.checks[0]?.answer(new Error('closed'))
  await settle()
  expect(directory.sources).toEqual([])
})

test('a second NAMESPACE during a check sends no second check', async () => {
  const client = new FakeClient()
  client.holdChecks = true
  const directory = newDirectory()
  await directory.attach(client)
  await client.announce('multiview', 'cam-1')
  await client.announce('multiview', 'cam-1')
  expect(client.checks).toHaveLength(1)
})

test('NAMESPACE_DONE during a check: the answer is ignored and the check still ends', async () => {
  const client = new FakeClient()
  client.holdChecks = true
  const directory = newDirectory()
  await directory.attach(client)
  await client.announce('multiview', 'cam-1')
  client.withdraw('multiview', 'cam-1')
  client.checks[0]?.answer('ok')
  await settle()
  expect(directory.sources).toEqual([])
  expect(client.unsubscribed).toEqual([1000n])
})

test('a new NAMESPACE after NAMESPACE_DONE: only the new check counts', async () => {
  const client = new FakeClient()
  client.holdChecks = true
  const directory = newDirectory()
  await directory.attach(client)
  await client.announce('multiview', 'cam-1')
  client.withdraw('multiview', 'cam-1')
  await client.announce('multiview', 'cam-1')
  expect(client.checks).toHaveLength(2)
  client.checks[0]?.answer('ok')
  await settle()
  expect(directory.sources).toEqual([])
  client.checks[1]?.answer('error')
  await settle()
  expect(directory.sources).toEqual([])
})

test('a check answered after attach to another client is ignored and ended on its client', async () => {
  const a = new FakeClient()
  a.holdChecks = true
  const directory = newDirectory()
  await directory.attach(a)
  await a.announce('multiview', 'cam-1')
  await directory.attach(new FakeClient())
  a.checks[0]?.answer('ok')
  await settle()
  expect(directory.sources).toEqual([])
  expect(a.unsubscribed).toEqual([1000n])
})
