import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('Showroom uses the shared Hits & Vibes layout gutters and centered single-column resolution', () => {
  const layout = read('src/components/Layout.jsx')
  const show = read('src/components/Showroom.jsx')
  const post = read('src/components/ShowroomPost.jsx')
  const css = read('src/styles/index.css')
  assert.match(layout, /w-full min-w-0 max-w-\[1600px\] mx-auto px-4 md:px-6 lg:px-8/)
  assert.match(show, /sr-showroom-screen mx-auto -mt-5 md:-mt-7 max-w-\[660px\]/)
  assert.match(show, /<CompactPageHeader[\s\S]*title="Showroom"[\s\S]*searchId="showroom-search"[\s\S]*fixed/)
  assert.match(show, /space-y-1\.5 sm:space-y-2\.5/)
  assert.match(post, /sr-post -mx-4 sm:mx-0 flex flex-col overflow-hidden rounded-none sm:rounded-2xl/)
  assert.doesNotMatch(css, /scroll-snap-type:\s*y mandatory/)
  assert.doesNotMatch(css, /scroll-snap-align:\s*start/)
})

test('Showroom renders editable craftHatPurpose titles and omits taglines (hat.motto)', () => {
  const post = read('src/components/ShowroomPost.jsx')
  const detail = read('src/components/ShowroomDetailModal.jsx')
  assert.match(post, /craftHatPurpose\(hat\)/)
  assert.doesNotMatch(post, /hat\.motto/)
  assert.match(detail, /craftHatPurpose\(hat\)/)
  assert.match(detail, /showTagline=\{false\}/)
  assert.doesNotMatch(detail, /hat\??\.motto/)
})

test('Showroom uses true fit for image and video without cropping, stretching or a blurred background', () => {
  const post = read('src/components/ShowroomPost.jsx')
  const media = read('src/components/ShowroomMedia.jsx')
  const detail = read('src/components/ShowroomDetailModal.jsx')
  assert.match(post, /<ShowroomMedia\s+media=\{media\}\s+alt=/)
  assert.doesNotMatch(post, /fit="(cover|ambient)"/)
  assert.doesNotMatch(media, /blur-2xl|scale-110|object-cover/)
  assert.doesNotMatch(media, /const ambient =/)
  assert.match(media, /const imageSrc = isImage \? cldImage\(url, \{ w: width, crop: 'limit' \}\) : ''/)
  assert.match(media, /const videoPoster = isVideo \? cldVideoPoster\(url, \{ w: width, crop: 'limit' \}\) : ''/)
  assert.match(media, /className="absolute inset-0 w-full h-full object-contain object-center bg-\[#F7F3EB\]"/)
  assert.match(media, /className=\{\x60absolute inset-0 w-full h-full object-contain object-center/)
  assert.match(media, /src=\{imageSrc\}/)
  assert.match(media, /poster=\{videoPoster\}/)
  assert.match(detail, /<ShowroomMedia\s+media=\{media\}\s+alt=/)
  assert.match(post, /onOpen=\{\(\) => onView\(hat\.id\)\}/)
})
