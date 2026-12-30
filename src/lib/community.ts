import { wechatInvite } from '../../scripts/issue-input.mjs'

// Keep the original links available alongside the recolored codes.
export const wechat = {
  ...wechatInvite,
  code: '/img/a/weekly-wechat.png',
  title: '微信加群',
}

export const qq = {
  original: '/img/a/qq.jpg',
  code: '/img/a/weekly-qq.png',
  title: 'QQ 加群',
  note: '群号 361917044',
}
