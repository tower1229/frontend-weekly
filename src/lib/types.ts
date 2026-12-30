export interface Cover {
  src: string
  href: string
  alt: string
  credit: string
  creditHtml?: string
  width: number
  height: number
}

export interface Issue {
  key: string
  url: string
  year: number
  number?: number
  label: string
  title: string
  date?: string
  headline: string
  summary: string
  topics: string[]
  headlines: string[]
  cover?: Cover
  html: string
  anchors: string[]
  legacy: boolean
  communityInvite?: boolean
}

export interface Guide {
  url: string
  title: string
  description: string
  html: string
}
