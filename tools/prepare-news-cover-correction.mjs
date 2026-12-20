// Offline-only. This creates a narrowly guarded proposal; it never runs SQL or connects to a server.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import newsBlocks from "../js/news-blocks.js";

export function prepare(input, { caption, photoSource, altText }) {
  assert(Number.isSafeInteger(input.news_id) && input.news_id > 0);
  assert(typeof input.news_title === "string" && input.news_title.trim());
  assert(newsBlocks.validate(input.blocks).ok);
  for (const value of [caption,photoSource,altText]) {
    assert(typeof value === "string" && value.trim() && value.length <= 500);
  }
  const exact = input.news_photos.filter(photo => photo.basename === photoSource && photo.caption === caption);
  assert.equal(exact.length,1,"Expected one selected source photo and its unchanged caption");
  const old = exact[0];
  const references = input.blocks.blocks.flatMap(block => block.type === "photos" ? block.paths : []);
  assert(references.includes(old.image_path));
  assert(Number.isSafeInteger(old.id) && old.id > 0);
  return {
    id: input.news_id, title: input.news_title, coverFit: "contain", expectedContent: input.blocks,
    photo: {
      id:old.id, imagePath:old.image_path, originalCaption:old.caption, originalAlt:old.alt_text ?? null,
      replacementAlt:old.alt_text === caption ? altText : old.alt_text ?? null, source:photoSource
    }
  };
}

export function proposedSQL(change) {
  const data = JSON.stringify(change);
  for (const tag of ["$approved_news_fix$", "$approved_news_fix_data$"]) assert(!data.includes(tag));
  return [
    "-- Offline-prepared proposal. Apply only after a separately authorized release and verified backup.",
    "-- There is no network action in the preparation tool. Add the news-cover-fit migration before this proposal.",
    "begin;",
    "do $approved_news_fix$",
    "declare",
    "  p jsonb := $approved_news_fix_data$" + data + "$approved_news_fix_data$::jsonb;",
    "  affected integer;",
    "begin",
    "  update public.news n set cover_fit=p->>'coverFit'",
    "    where n.id=(p->>'id')::bigint and n.title=p->>'title' and n.published and n.content_blocks=p->'expectedContent'",
    "      and (n.cover_fit is null or n.cover_fit=p->>'coverFit');",
    "  get diagnostics affected=row_count;",
    "  if affected<>1 then raise exception 'Unexpected news state: no changes saved'; end if;",
    "  update public.news_photos f set caption=null, alt_text=p->'photo'->>'replacementAlt'",
    "    where f.news_id=(p->>'id')::bigint and f.id=(p->'photo'->>'id')::bigint",
    "      and f.image_path=p->'photo'->>'imagePath' and f.caption=p->'photo'->>'originalCaption'",
    "      and f.alt_text is not distinct from (p->'photo'->>'originalAlt');",
    "  get diagnostics affected=row_count;",
    "  if affected<>1 then raise exception 'Unexpected photo state: no changes saved'; end if;",
    "end $approved_news_fix$;",
    "commit;",
    ""
  ].join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [source,selection,format="json"] = process.argv.slice(2);
  assert(source && selection && ["json","sql"].includes(format), "Usage: node tools/prepare-news-cover-correction.mjs <local-input.json> <selection.json> [json|sql]");
  const input = JSON.parse(await readFile(source,"utf8"));
  const options = JSON.parse(await readFile(selection,"utf8"));
  const correction = prepare(input,options);
  process.stdout.write(format === "sql" ? proposedSQL(correction) : JSON.stringify(correction,null,2) + "\n");
}
