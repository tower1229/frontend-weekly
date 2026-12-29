import type { APIRoute } from 'astro'
import { publicMedia, serveAsset } from '../../lib/media'
export async function getStaticPaths() {
  return (await publicMedia()).map(path => ({ params: { asset: path.slice('/img/'.length) }, props: { path } }))
}
export const GET: APIRoute = ({ props }) => serveAsset(props.path)
