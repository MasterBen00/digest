import { describe, expect, it } from 'vitest'
import { parseAddress, stripFwdPrefix, unwrapForward } from '../worker/lib/forward'
import { detectSender, nameFromAddress, parseListId, tidyName } from '../worker/lib/sender'

describe('sender detection', () => {
  it('prefers a List-Id name, then the From name, then the domain', () => {
    expect(detectSender({ from: { name: 'Crew', address: 'Crew@MorningBrew.example' }, listIdHeader: '"Morning Brew" <mb.list-id.example>' })).toEqual({
      address: 'crew@morningbrew.example',
      name: 'Morning Brew',
      listId: 'mb.list-id.example',
    })
    expect(detectSender({ from: { name: 'Ben at Stratechery', address: 'ben@stratechery.example' } }).name).toBe('Stratechery')
    expect(detectSender({ from: { name: 'noreply', address: 'noreply@mail.acme-news.example' } }).name).toBe('Acme-news')
    expect(detectSender({ from: { name: '', address: 'x@substack.com' } }).name).toBe('Substack')
  })

  it('uses the original sender of a manual forward and ignores the wrapper List-Id', () => {
    const s = detectSender({
      from: { name: 'Me', address: 'me@gmail.com' },
      original: { name: 'The Dhaka Dispatch', address: 'editor@dhakadispatch.example' },
      listIdHeader: '<me.gmail.example>',
    })
    expect(s).toEqual({ address: 'editor@dhakadispatch.example', name: 'The Dhaka Dispatch', listId: null })
  })

  it('parses List-Id and names', () => {
    expect(parseListId('<abc.list-id.example>')).toEqual({ name: null, id: 'abc.list-id.example' })
    expect(parseListId(null)).toBeNull()
    expect(tidyName('"Lenny from Lenny\'s Newsletter"')).toBe("Lenny's Newsletter")
    expect(nameFromAddress('news@email.example.co')).toBe('Example')
  })
})

describe('forward unwrapping', () => {
  it('parses Gmail, Apple Mail and Outlook forward headers', () => {
    const gmail = unwrapForward(
      'Note from me\n\n---------- Forwarded message ---------\nFrom: **Signal** <hi@signal.example>\nDate: Mon, Nov 23, 2026 at 5:45 AM\nSubject: Fwd: Hello\nTo: <me@gmail.com>\n\nBody here.',
    )
    expect(gmail).toMatchObject({ from: { name: 'Signal', address: 'hi@signal.example' }, subject: 'Fwd: Hello', body: 'Body here.' })
    const apple = unwrapForward('Begin forwarded message:\n\nFrom: Signal <hi@signal.example>\nSubject: Hello\nDate: 23 November 2026 at 05:45:00 GMT+6\n\nBody.')
    expect(apple?.from?.address).toBe('hi@signal.example')
    const outlook = unwrapForward('-----Original Message-----\nFrom: hi@signal.example\nSent: Monday, November 23, 2026 5:45 AM\nSubject: Hello\n\nBody.')
    expect(outlook?.from).toEqual({ name: '', address: 'hi@signal.example' })
    expect(unwrapForward('Just a normal newsletter.')).toBeNull()
  })

  it('strips Fwd prefixes and parses addresses', () => {
    expect(stripFwdPrefix('Fwd: FW: Re-launch')).toBe('Re-launch')
    expect(stripFwdPrefix('[Fwd: Hello]')).toBe('Hello')
    expect(parseAddress('"Dev, Weekly" <dev_weekly@x.example>')).toEqual({ name: 'Dev, Weekly', address: 'dev_weekly@x.example' })
    expect(parseAddress('nobody')).toBeNull()
  })
})
