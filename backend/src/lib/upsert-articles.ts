import { readFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, join } from "path"
import { ContentItem } from "../models/ContentItem.js"
import { cacheDel } from "../config/redis.js"

type Localized = { ar: string; en: string }
type SeedArticle = {
  slug: string
  sortOrder?: number
  title: Localized
  excerpt: Localized
  description: Localized
  features: { ar: string[]; en: string[] }
  image?: string
}

const __dirname = dirname(fileURLToPath(import.meta.url))

/** `overwrite: false` only adds missing articles, so edits made in the CMS survive a restart. */
export async function upsertArticlesFromSeed({ overwrite }: { overwrite: boolean }) {
  const path = join(__dirname, "../data/articles-seed.json")
  const articles = JSON.parse(readFileSync(path, "utf-8")) as SeedArticle[]
  const slugs = new Set<string>()

  for (const [index, item] of articles.entries()) {
    slugs.add(item.slug)
    const fields = {
      type: "article" as const,
      slug: item.slug,
      groupSlug: "",
      groupTitle: { ar: "", en: "" },
      title: item.title,
      excerpt: item.excerpt,
      description: item.description,
      features: item.features,
      image: item.image ?? "",
      published: true,
      sortOrder: item.sortOrder ?? index,
    }
    await ContentItem.updateOne({ slug: item.slug }, overwrite ? { $set: fields } : { $setOnInsert: fields }, {
      upsert: true,
    })
  }

  await cacheDel("public:content:article")
  return slugs
}
