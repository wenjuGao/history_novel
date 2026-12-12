import assert from "node:assert/strict";
import { prefillChapterState } from "../src/lib/chapter-prefill.ts";

const draft = {
	chapterId: "chapter-01", inputHash: "v2", status: "draft", metaJson: null,
	content: "# 送信\n朱全忠回到汴州。朱全忠与李克用决裂。李克用尚不知道密信的内容。信使下落不明。",
};
const chapter = { synopsis: "两人决裂，密信未至。", endingHook: "谁截走了密信？" };
const inferred = prefillChapterState(draft, chapter, []);
assert.equal(inferred.suggested, true);
assert.deepEqual(inferred.initial, {
	summary: chapter.synopsis,
	locations: ["朱全忠回到汴州。"],
	relations: ["朱全忠与李克用决裂。"],
	knowledge: ["李克用尚不知道密信的内容。"],
	threads: ["信使下落不明。"],
});

const storyState = { ...inferred.initial, summary: "生成摘要", relations: ["关系紧张"] };
const metaJson = JSON.stringify({ storyState });
for (const meta of [metaJson, JSON.stringify({ notes: metaJson.slice(0, -1) }), JSON.stringify({ notes: metaJson.replace(/]}}$/, "}}") })]) {
	const result = prefillChapterState({ ...draft, metaJson: meta }, chapter, []);
	assert.deepEqual(result.initial, storyState);
	assert.equal(result.suggested, false);
}

const confirmed = { ...storyState, chapterId: draft.chapterId, draftInputHash: "v2", summary: "作者修订", relations: [] };
const accepted = { ...draft, status: "accepted", metaJson };
const reopened = prefillChapterState(accepted, chapter, [confirmed]);
assert.equal(reopened.initial.summary, "作者修订");
assert.deepEqual(reopened.initial.relations, [], "保留作者主动清空的字段");
assert.equal(prefillChapterState({ ...accepted, inputHash: "v3" }, chapter, [confirmed]).initial.summary, "生成摘要");
assert.equal(prefillChapterState(draft, chapter, [confirmed]).initial.summary, chapter.synopsis, "重生成不能沿用旧稿的确认结果");

const fallback = prefillChapterState({ ...draft, metaJson: "{", content: "# 标题\n信已送达。" }, undefined, []);
assert.equal(fallback.initial.summary, "信已送达。");
assert.deepEqual(fallback.initial.relations, []);
const partial = prefillChapterState({ ...draft, metaJson: JSON.stringify({ storyState: { locations: "驿站", summary: " " } }) }, chapter, []);
assert.deepEqual(partial.initial.locations, ["驿站"]);
assert.deepEqual(partial.initial.knowledge, inferred.initial.knowledge);
assert.equal(partial.initial.summary, chapter.synopsis);
console.log("章节故事状态预填测试通过");
