// Per-suite temporary covers. No checked-in image or working draft is changed.
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import sharp from "sharp";
import { readSubmission } from "./issue-content.mjs";

export const title = "# 开发者周刊：2027-1 期";
export const description = "靛蓝海湾和礁石";
export const attribution = "摄影：示例摄影师";
export const link = "https://www.bing.com/search?q=%E9%9D%9B%E8%93%9D%E6%B5%B7%E6%B9%BE&form=hpcapt";
export const releaseDate = "2027-01-04";
const imageDate = "20270104";
export const imageDirectory = "public/img/bing";

export function makeCover({ date = imageDate, ext = "png", href = link, alt = description, credit = attribution } = {}) {
  return "[![" + alt + "](/img/bing/" + date + "." + ext + ")](" + href + ")\n\n" + credit;
}

export function draft(body = "", { cover = makeCover(), frontmatter = "" } = {}) {
  return [frontmatter, title, cover, body].filter(Boolean).join("\n\n") + "\n";
}

export function entry(title, path = title, intro = "这是一段公开的客观导读。", comments = "") {
  return ["- [" + title + "](https://example.test/" + path + ")", comments, "> " + intro].filter(Boolean).join("\n\n");
}

export function recommendations(count) {
  return Array.from({ length: count }, (_, index) => entry("推荐 " + index, "article-" + index)).join("\n\n");
}

export async function submissionFixture() {
  const root = await mkdtemp(join(tmpdir(), "weekly-submission-"));
  after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, imageDirectory);
  await mkdir(dir, { recursive: true });
  const pixel = sharp({ create: { width: 20, height: 15, channels: 3, background: "#548773" } });
  const png = await pixel.clone().png().toBuffer();
  const jpeg = await pixel.clone().jpeg().toBuffer();
  await Promise.all([
    ...["20270104", "20261229", "20261228", "20270105"].map(day => writeFile(join(dir, day + ".png"), png)),
    writeFile(join(dir, "20270104.webp"), await pixel.clone().webp().toBuffer()),
    writeFile(join(dir, "20270104.jpg"), png),
    writeFile(join(dir, "20270103.jpeg"), jpeg),
    writeFile(join(dir, "20270103.jpg"), jpeg.subarray(0, -10)),
    writeFile(join(root, "outside.png"), png),
  ]);
  await symlink(join(root, "outside.png"), join(dir, "20270102.png"));

  function inspect(source, options = {}) {
    return readSubmission(source, { root, key: "2027/phase-1", date: releaseDate, ...options });
  }
  return { root, inspect };
}
