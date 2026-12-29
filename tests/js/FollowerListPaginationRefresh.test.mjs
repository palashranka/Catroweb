import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { withDisabledButton } from '../../assets/Components/PendingButton.js'

const source = readFileSync(
  new URL('../../assets/User/FollowerOverview.js', import.meta.url),
  'utf8',
)
  .replace(/^import .*$/gm, '')
  .replaceAll("await import('sweetalert2')", 'sweetalert')

const users = (prefix, count, isFollowing = false) =>
  Array.from({ length: count }, (_, i) => {
    const name = `${prefix}${String(i + 1).padStart(3, '0')}`
    return { id: name, username: name, is_following: isFollowing }
  })

// Pages a list like the API: sorted by username, a cursor after the last user, 20 by default, at most 50.
function makeServer(lists) {
  const requests = []
  const held = []
  let failLists = false
  const sorted = (list) => list.toSorted((a, b) => a.username.localeCompare(b.username))

  function page(list, params) {
    const limit = Number(params.get('limit') ?? 20)
    if (limit < 1 || limit > 50) return new Response(null, { status: 400 })
    const all = sorted(list)
    const cursor = params.get('cursor')
    const start = cursor ? all.findIndex((user) => user.username > cursor) : 0
    const data = start < 0 ? [] : all.slice(start, start + limit)
    const has_more = start >= 0 && start + limit < all.length
    return Response.json({
      data: structuredClone(data),
      has_more,
      next_cursor: has_more ? data.at(-1).username : null,
      total_followers: lists.followers.length,
      total_following: lists.following.length,
    })
  }

  // Like fetch(), rejects once its request is aborted.
  const abortable = (signal) => {
    if (signal?.aborted) throw new DOMException('The request was aborted.', 'AbortError')
  }

  async function fetch(url, options = {}) {
    abortable(options.signal)
    const method = options.method ?? 'GET'
    const { pathname, searchParams } = new URL(url, 'http://test')
    requests.push(`${method} ${pathname}${searchParams.size ? `?${searchParams}` : ''}`)
    const [, , , target, action] = pathname.split('/')
    if (method !== 'GET') {
      lists.onChange?.(action, target)
      return new Response(null, { status: method === 'POST' ? 200 : 204 })
    }
    if (lists.hold?.(searchParams)) {
      const { promise, resolve } = Promise.withResolvers()
      held.push(resolve)
      await promise
      abortable(options.signal)
    }
    if (failLists) return new Response(null, { status: 500 })
    return page(action === 'followers' ? lists.followers : lists.following, searchParams)
  }

  return {
    fetch,
    requests,
    release() {
      for (const resolve of held.splice(0)) resolve()
    },
    failLists: () => (failLists = true),
  }
}

function makeElement(properties = {}) {
  const listeners = {}
  return {
    dataset: {},
    style: {},
    hidden: false,
    disabled: false,
    listeners,
    setAttribute() {},
    append() {},
    after() {},
    addEventListener: (type, listener) => (listeners[type] = listener),
    classList: { toggle() {} },
    querySelectorAll: () => [],
    ...properties,
  }
}

function makeCards() {
  let html = []
  return makeElement({
    replaceChildren: () => (html = []),
    insertAdjacentHTML: (_where, card) => html.push(card),
    names: () => html.map((card) => card.match(/class="h4">([^<]+)</)[1]),
    button: (name) =>
      html.find((card) => card.includes(`>${name}<`)).match(/(unfollow-btn|follow-btn)/)[1],
  })
}

// The Followers and Following lists of user 1, as /app/follower and both profile pages show them.
async function openLists(lists) {
  const server = makeServer(lists)
  const cards = { follower: makeCards(), following: makeCards() }
  const created = []
  const snackbars = []
  let tabClick
  runInNewContext(source, {
    sweetalert: { default: { fire: async () => ({ value: true }) } },
    escapeHtml: (text) => text,
    escapeAttr: (text) => text,
    buildPictureHTML: () => '',
    withDisabledButton,
    showSnackbar: (_selector, message) => snackbars.push(message),
    SnackbarDuration: {},
    fetch: server.fetch,
    console: { ...console, error() {} },
    AbortController,
    URLSearchParams,
    window: { location: {} },
    document: {
      addEventListener: (_type, listener) => listener(),
      createElement: () => {
        const element = makeElement()
        created.push(element)
        return element
      },
      getElementById: (id) => {
        if (id.includes('count')) return null
        if (id === 'follower-cards' || id === 'following-cards') return cards[id.split('-')[0]]
        return makeElement()
      },
      querySelector: (selector) =>
        ({
          '.js-follower-overview': makeElement({
            dataset: { userId: '1', userRole: 'user', unfollowButton: 'Unfollow %username%' },
          }),
          '.tab-content': makeElement({
            addEventListener: (_type, listener) => (tabClick = listener),
          }),
        })[selector] ?? null,
    },
  })
  const settle = async () => {
    for (let i = 0; i < 30; i++) await setImmediate()
  }
  await settle()

  const loadMore = (endpoint) => created.find((element) => element.id === `${endpoint}-load-more`)
  return {
    cards,
    server,
    snackbars,
    settle,
    loadMore,
    async clickLoadMore(endpoint) {
      loadMore(endpoint).listeners.click()
      await settle()
    },
    async click(action, userId) {
      const button = makeElement({ dataset: { userId, userName: userId }, isConnected: true })
      tabClick({
        target: { closest: (selector) => (selector === `.${action}-btn` ? button : null) },
        preventDefault() {},
        stopImmediatePropagation() {},
      })
      await settle()
    },
  }
}

const range = (prefix, from, to) =>
  users(prefix, to)
    .slice(from - 1)
    .map((user) => user.username)

test('following someone keeps the users loaded with Load More', async () => {
  const lists = { followers: users('F', 45), following: [] }
  lists.onChange = (action, target) => {
    lists.followers.find((user) => user.id === target).is_following = action === 'follow'
  }
  const page = await openLists(lists)
  await page.clickLoadMore('followers')
  assert.deepEqual(page.cards.follower.names(), range('F', 1, 40))

  await page.click('follow', 'F030')

  assert.deepEqual(page.cards.follower.names(), range('F', 1, 40))
  assert.equal(page.cards.follower.button('F030'), 'unfollow-btn')
  assert.equal(page.loadMore('followers').hidden, false)

  await page.clickLoadMore('followers')
  assert.deepEqual(page.cards.follower.names(), range('F', 1, 45))
  assert.equal(page.loadMore('followers').hidden, true)
})

test('a user who joins a list moves the last shown one to the next Load More', async () => {
  // The viewer's own lists: following someone adds them to the Following list.
  const lists = { followers: users('A', 1), following: users('G', 45, true) }
  lists.followers[0] = { id: 'G015a', username: 'G015a', is_following: false }
  lists.onChange = (action, target) => {
    if (action === 'follow') {
      lists.followers[0].is_following = true
      lists.following.push({ id: target, username: target, is_following: true })
    }
  }
  const page = await openLists(lists)
  await page.clickLoadMore('following')

  await page.click('follow', 'G015a')

  assert.deepEqual(page.cards.following.names(), [
    ...range('G', 1, 15),
    'G015a',
    ...range('G', 16, 39),
  ])
  assert.equal(page.loadMore('following').hidden, false)

  await page.clickLoadMore('following')
  assert.deepEqual(page.cards.following.names(), [
    ...range('G', 1, 15),
    'G015a',
    ...range('G', 16, 45),
  ])
})

test('a user who leaves a list is removed without losing or repeating anyone', async () => {
  const lists = { followers: [], following: users('G', 45, true) }
  lists.onChange = (action, target) => {
    if (action === 'unfollow')
      lists.following = lists.following.filter((user) => user.id !== target)
  }
  const page = await openLists(lists)
  await page.clickLoadMore('following')

  await page.click('unfollow', 'G020')

  const shown = page.cards.following.names()
  assert.ok(!shown.includes('G020'))
  for (const name of range('G', 1, 40).filter((name) => name !== 'G020')) {
    assert.ok(shown.includes(name), `${name} is still shown`)
  }

  await page.clickLoadMore('following')
  assert.deepEqual(
    page.cards.following.names(),
    range('G', 1, 45).filter((name) => name !== 'G020'),
  )
})

test('users followed at the same time keep the list as long, nobody lost or repeated', async () => {
  const lists = { followers: [], following: users('G', 45, true) }
  lists.onChange = (action, target) => {
    if (action === 'follow')
      lists.following.push({ id: target, username: target, is_following: true })
  }
  const page = await openLists(lists)
  await page.clickLoadMore('following')
  assert.deepEqual(page.cards.following.names(), range('G', 1, 40))

  await Promise.all([page.click('follow', 'A001'), page.click('follow', 'A002')])

  assert.deepEqual(page.cards.following.names(), ['A001', 'A002', ...range('G', 1, 38)])
  assert.equal(page.loadMore('following').hidden, false)

  await page.clickLoadMore('following')
  assert.deepEqual(page.cards.following.names(), ['A001', 'A002', ...range('G', 1, 45)])
  assert.equal(page.loadMore('following').hidden, true)
})

test('several users joining and leaving at once, the last shown one included', async () => {
  const lists = { followers: [], following: users('G', 45, true) }
  lists.onChange = (action, target) => {
    if (action === 'follow')
      lists.following.push({ id: target, username: target, is_following: true })
    else lists.following = lists.following.filter((user) => user.id !== target)
  }
  const page = await openLists(lists)
  await page.clickLoadMore('following')
  page.server.requests.length = 0

  await Promise.all([
    page.click('follow', 'A001'),
    page.click('follow', 'A002'),
    page.click('follow', 'G020a'),
    page.click('unfollow', 'G010'),
    page.click('unfollow', 'G040'),
  ])

  const all = ['A001', 'A002', ...range('G', 1, 45)].filter(
    (name) => !['G010', 'G040'].includes(name),
  )
  all.splice(all.indexOf('G020') + 1, 0, 'G020a')
  assert.deepEqual(page.cards.following.names(), all.slice(0, 40))
  // One request for each of the 5 reloads.
  const reloads = page.server.requests.filter((request) =>
    request.startsWith('GET /api/users/1/following'),
  )
  assert.deepEqual(reloads, Array(5).fill('GET /api/users/1/following?limit=40'))

  await page.clickLoadMore('following')
  assert.deepEqual(page.cards.following.names(), all)
  assert.equal(page.loadMore('following').hidden, true)
})

test('a user right after the shown ones leaving while the list loads again does not load the whole list', async () => {
  const lists = { followers: users('F', 540), following: [] }
  // F041 leaves just as the list is loaded again.
  lists.hold = (params) => {
    if (params.get('limit') === '40') {
      lists.followers = lists.followers.filter((user) => user.id !== 'F041')
    }
    return false
  }
  const page = await openLists(lists)
  await page.clickLoadMore('followers')
  page.server.requests.length = 0

  await page.click('follow', 'F010')

  assert.deepEqual(page.cards.follower.names(), range('F', 1, 40))
  const reloads = page.server.requests.filter((request) => request.includes('/followers'))
  assert.deepEqual(reloads, ['GET /api/users/1/followers?limit=40'])

  await page.clickLoadMore('followers')
  assert.deepEqual(page.cards.follower.names(), [...range('F', 1, 40), ...range('F', 42, 61)])
})

test('a user who joins right after the shown ones while the list loads again is not lost', async () => {
  const lists = { followers: users('F', 540), following: [] }
  // Holds the reload, and F040a joins before it is answered.
  let held = false
  lists.hold = (params) => {
    if (held || !params.has('limit')) return false
    held = true
    return true
  }
  const page = await openLists(lists)
  await page.clickLoadMore('followers')
  page.server.requests.length = 0

  const follow = page.click('follow', 'F010')
  await page.settle()
  lists.followers.push({ id: 'F040a', username: 'F040a', is_following: false })
  page.server.release()
  await follow
  await page.settle()

  assert.deepEqual(page.cards.follower.names(), range('F', 1, 40))
  const reloads = page.server.requests.filter((request) => request.includes('/followers'))
  assert.deepEqual(reloads, ['GET /api/users/1/followers?limit=40'])
  assert.equal(page.loadMore('followers').hidden, false)

  await page.clickLoadMore('followers')
  assert.deepEqual(page.cards.follower.names(), [
    ...range('F', 1, 40),
    'F040a',
    ...range('F', 41, 59),
  ])
})

test('each list keeps its own progress, and a list without Load More is loaded as before', async () => {
  const lists = { followers: users('F', 45), following: users('G', 30, true) }
  const page = await openLists(lists)
  await page.clickLoadMore('followers')
  page.server.requests.length = 0

  await page.click('follow', 'F030')

  assert.deepEqual(page.server.requests, [
    'POST /api/users/F030/follow',
    'GET /api/users/1/followers?limit=40',
    'GET /api/users/1/following',
  ])
  assert.equal(page.cards.follower.names().length, 40)
  assert.deepEqual(page.cards.following.names(), range('G', 1, 20))
})

test('more than one page of the API maximum is loaded again in steps', async () => {
  const lists = { followers: users('F', 120), following: [] }
  const page = await openLists(lists)
  for (let i = 0; i < 3; i++) await page.clickLoadMore('followers')
  assert.equal(page.cards.follower.names().length, 80)
  page.server.requests.length = 0

  await page.click('follow', 'F010')

  assert.deepEqual(
    page.server.requests.filter((request) => !request.includes('/following')),
    [
      'POST /api/users/F010/follow',
      'GET /api/users/1/followers?limit=50',
      'GET /api/users/1/followers?limit=30&cursor=F050',
    ],
  )
  assert.deepEqual(page.cards.follower.names(), range('F', 1, 80))
})

test('a page that is still loading is kept when someone is followed meanwhile', async () => {
  const lists = { followers: users('F', 45), following: [] }
  lists.hold = (params) => params.has('cursor') && !params.has('limit')
  const page = await openLists(lists)
  page.loadMore('followers').listeners.click()
  await page.settle()

  const follow = page.click('follow', 'F005')
  page.server.release()
  await follow
  await page.settle()

  assert.deepEqual(page.cards.follower.names(), range('F', 1, 40))
})

test('the loaded users stay when the lists cannot be loaded again', async () => {
  const lists = { followers: users('F', 45), following: [] }
  const page = await openLists(lists)
  await page.clickLoadMore('followers')
  page.server.failLists()

  await page.click('follow', 'F030')

  assert.deepEqual(page.cards.follower.names(), range('F', 1, 40))
  assert.ok(page.snackbars.length > 0)
})
