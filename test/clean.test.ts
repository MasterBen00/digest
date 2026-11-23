import { describe, expect, it } from 'vitest'
import { cleanUrl, extractLinks, htmlToMarkdown, stripBoilerplate, textForModel, textToMarkdown, wordCount } from '../worker/lib/clean'

const clean = (html: string) => stripBoilerplate(htmlToMarkdown(html))

describe('htmlToMarkdown', () => {
  it('keeps headings, paragraphs, lists and links', () => {
    const md = htmlToMarkdown('<h2>Big news</h2><p>Hello <b>world</b>, see <a href="https://a.example/x">this post</a>.</p><ul><li>One</li><li>Two</li></ul>')
    expect(md).toBe('## Big news\n\nHello world, see [this post](https://a.example/x).\n\n- One\n- Two')
  })

  it('drops scripts, styles, images, tracking pixels and hidden preheaders', () => {
    const md = htmlToMarkdown(`<!doctype html><html><head><style>p{}</style><script>alert(1)</script></head><body>
      <span style="display:none;max-height:0">Preview text &zwnj;&#847;&#847;</span>
      <div class="preheader">More preview</div>
      <img src="https://t.example/open.gif" width="1" height="1">
      <p>Real content here.</p><a href="https://t.example/c"><img src="banner.png"></a></body></html>`)
    expect(md).toBe('Real content here.')
  })

  it('treats table layouts as blocks and keeps mailto text only', () => {
    const md = htmlToMarkdown('<table><tr><td>Left cell</td><td>Right <a href="mailto:a@b.c">a@b.c</a></td></tr></table>')
    expect(md).toBe('Left cell\n\nRight a@b.c')
  })

  it('removes invisible padding characters', () => {
    expect(htmlToMarkdown('<p>Hi​͏­ there</p>')).toBe('Hi there')
  })
})

describe('cleanUrl', () => {
  it('strips tracking params and rejects non-http URLs', () => {
    expect(cleanUrl('https://x.example/a?utm_source=nl&utm_medium=email&id=4&mc_eid=9')).toBe('https://x.example/a?id=4')
    expect(cleanUrl('javascript:alert(1)')).toBeNull()
    expect(cleanUrl('not a url')).toBeNull()
  })
})

describe('stripBoilerplate', () => {
  it('removes view-in-browser, social bars, sponsor blocks and the footer', () => {
    const md = clean(`
      <p><a href="https://n.example/web">View this email in your browser</a></p>
      <h1>Today</h1>
      <p>The first story is about something that matters a lot to readers.</p>
      <p>The second story has more detail on a different, also important thing.</p>
      <p>SPONSORED</p>
      <p>Buy our product, it is great and you will love it.</p>
      <p>The third story wraps things up with numbers like 42% growth.</p>
      <p><a href="https://twitter.com/n">Twitter</a> | <a href="https://www.linkedin.com/company/n">LinkedIn</a></p>
      <p>You are receiving this because you subscribed. <a href="https://n.example/u">Unsubscribe</a></p>
      <p>123 Main Street, Springfield</p>
      <p>© 2026 Newsletter Inc. All rights reserved.</p>`)
    expect(md).toBe(
      '# Today\n\nThe first story is about something that matters a lot to readers.\n\nThe second story has more detail on a different, also important thing.\n\nThe third story wraps things up with numbers like 42% growth.',
    )
  })

  it('drops navigation link bars but keeps link roundups with prose', () => {
    const md = clean(`<p>Intro paragraph that is long enough to be real content for the reader.</p>
      <p><a href="https://n.example/a">About</a> | <a href="https://n.example/b">Archive</a> | <a href="https://n.example/c">Jobs</a> | <a href="https://n.example/d">RSS</a></p>
      <ul><li><a href="https://e.example/pg">Postgres as a queue</a> - a practical write-up.</li></ul>`)
    expect(md).toContain('Postgres as a queue')
    expect(md).not.toContain('Archive')
  })

  it('keeps sentences that merely start with words like "Shares"', () => {
    expect(clean('<p>Shares of chip makers jumped 5% on strong guidance today.</p>')).toBe('Shares of chip makers jumped 5% on strong guidance today.')
  })

  it('does not cut the body when "unsubscribe" appears early', () => {
    const md = clean(`<p>Step zero: how to cancel subscriptions you forgot about, a guide in three steps.</p>
      <p>Step one is to list every recurring charge on your card statements this month.</p>
      <p>Step two is to cancel the ones you have not used in ninety days or more.</p>`)
    expect(md).toContain('Step two')
  })
})

describe('textToMarkdown', () => {
  it('unwraps hard-wrapped lines and links bare URLs', () => {
    const md = textToMarkdown('Hello there,\nthis is wrapped.\n\nDownload: <https://jdk.example.net/27/?utm_source=x>\nMore at https://a.example/b')
    expect(md).toBe('Hello there, this is wrapped.\n\nDownload: [jdk.example.net](https://jdk.example.net/27/) More at [a.example](https://a.example/b)')
  })
})

describe('links', () => {
  const md =
    '[Read more](https://a.example/story) and [Subscribe](https://a.example/sub) and [Twitter](https://twitter.com/a) and [Big story](https://b.example/x) and [Big story again](https://b.example/x)'
  it('extracts main links, titles generic anchors by host, skips boring and duplicate ones', () => {
    expect(extractLinks(md)).toEqual([
      { title: 'a.example', url: 'https://a.example/story' },
      { title: 'Big story', url: 'https://b.example/x' },
    ])
  })
  it('numbers links for the model', () => {
    const links = extractLinks(md)
    expect(textForModel('See [Big story](https://b.example/x) and [Other](https://c.example)', links)).toBe('See Big story [2] and Other')
  })
  it('counts words without URLs', () => {
    expect(wordCount('Two [words](https://x.example/a-very-long-url) — here')).toBe(3)
  })
})
