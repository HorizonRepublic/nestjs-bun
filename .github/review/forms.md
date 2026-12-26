# Forms of review comments

What the automated review of `.github/workflows/review.yml` posts on a pull request, and how it looks.

## Rules

- English, dry and exact. No greeting, praise, thanks, advertising, tips, or prompts for other tools.
- The first line of a comment is enough to know what is wrong. Everything longer goes into a closed section.
- Leave out a section or a row that has nothing to say. Never write "none" or "n/a".
- Names of code between backticks: `@Get` outside of them notifies a person.
- Only the icons below, and only where the forms have them.

| Icon            | Severity | Meaning                                                                                                                                                       |
| --------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| :red_circle:    | Critical | Lets somebody past a check, gives data of one client to another, loses data, or lets one client stop or block the process. In a workflow: gives away a secret |
| :orange_circle: | Major    | Every other finding that `REVIEW.md` calls important, for whom it says                                                                                        |
| :yellow_circle: | Minor    | Optional                                                                                                                                                      |

A mistake that was there before the pull request has "Existing" after its severity. It does not hold up the merge.

Categories: Correctness, Security, Compatibility, Performance, Tests, Documentation, API.

Merge risk is the worst that a mistake in this change could do, together with the findings that are open:

| Icon            | Level    | Meaning                                                                     |
| --------------- | -------- | --------------------------------------------------------------------------- |
| :green_circle:  | Low      | Cannot change what a published package does, nor touch secrets or a release |
| :yellow_circle: | Moderate | Would show in rare cases, or is easy to undo                                |
| :orange_circle: | High     | Could give wrong answers or break applications                              |
| :red_circle:    | Critical | Has an open critical finding                                                |

## Numbers

Each finding has a number, `R1`, `R2` and so on, that it keeps for the life of the pull request: in its comment, in the summary and after every push. A new finding takes the next free one; a number is never used again.

For tools, an invisible last line with the number, severity, who meets it, category, place and commit is added to each comment when it is posted. Do not write it.

## Inline comment

One finding on the line that causes it. The title says what to do, in one sentence. The text says what goes wrong and when, in at most three. "Met by" says who meets it, as `REVIEW.md` asks: anybody who wants to, usual, or unusual, and the package, page or client that shows it. Leave it out for tests, texts, types, speed, workflows, scripts and releases; `metBy` is then null.

````markdown
:red_circle: **R3** · **Critical** · Security

**Do not copy the value before the serialization.**

The copy has no `toJSON()` of its class any more. Fields that it hides go out to the client.

| Input                                              | Expected   | Actual                       |
| -------------------------------------------------- | ---------- | ---------------------------- |
| `GET /users/1`, an entity whose `toJSON()` hides one | `{"id":1}` | `{"id":1,"password":"..."}` |

**Met by:** usual. Mongoose documents have a `toJSON()`, and its guide shows how to hide fields with it.

**Done when:** `GET /users/1` answers `{"id":1}`, and a test covers it.

<details>
<summary>Evidence</summary>

`send()` spreads the value, which leaves the methods of its class behind:

https://github.com/HorizonRepublic/nestjs-bun/blob/<full commit>/libs/platform/src/adapters/bun-http-response.ts#L351-L354

Read, not run.

</details>

<details>
<summary>Suggested fix</summary>

```diff
-    return JSON.stringify({ ...value });
+    return JSON.stringify(value);
```

</details>
````

- The table has one row for each input that shows the mistake, at most three. Leave it out where nothing can be compared, as for a missing test.
- "Done when" is something a person or a test can check, not "the problem is fixed".
- Evidence shows the way through the code. Link to lines of this repository with the full commit, each link on a line of its own: GitHub then shows the code, and it stays right after a push. Code of a package is named with its version and path. It ends with "Read, not run.", or "Run." where that is true.
- Use a `suggestion` block in place of `diff` when it replaces exactly the lines of the comment and is the whole fix: GitHub can then commit it.
- No suggested fix when the right one is not clear: say in the text what has to be decided.
- The same mistake in other places: one comment, with the places listed under Evidence.

## Summary

One for each pull request, always about its last commit.

```markdown
### :red_circle: Merge risk: Critical

Entities with a `toJSON()` give away the fields it hides, and every route sends its answers this way. Fix R3 before the merge.

|                 |     | Finding                                                | Location                   |
| --------------- | --- | ------------------------------------------------------ | -------------------------- |
| :red_circle:    | R3  | [Do not copy the value before the serialization]({{R3}}) | `bun-http-response.ts:354` |
| :yellow_circle: | R4  | [Add a benchmark for fixed headers]({{R4}})              | `header-set.ts:96`         |

**Since the last review:** fixed R1, R2 · open R3 · new R4

<details>
<summary>Changes</summary>

| Area             | What changes                                       |
| ---------------- | -------------------------------------------------- |
| Response headers | Fixed headers of a route are built once and shared |
| Tests            | Headers are compared with `NodeAdapter`            |

</details>

<details>
<summary>Check by hand (1)</summary>

- A slow client on Linux that takes 3 MB at 40 KB/s

</details>

<sub>Reviewed `45b300d` · 1 critical · 1 minor</sub>
```

- The text has at most two sentences: what could go wrong, and what to do before the merge.
- The table has every finding that is open, also those of earlier reviews, from the most to the least serious. A new one is linked with its number in double braces, as above; an earlier one with its address. Without any, "No findings." stands in its place.
- A finding on lines that the pull request does not change has no comment of its own: it is added below the summary. Its number and state still stand in the table.
- Changes is left out for a pull request that its title describes in full.
- "Since the last review" is left out in the first one. A finding counts as fixed only when the code of this commit shows it, not because a reply or a commit message says so. One that was turned down with a good reason is "declined". Both leave the table, and their threads are resolved.
- Changes has at most six rows, by area and not by file, each in a few words.
- Check by hand has at most five things: what no test covers, a serious doubt with what would settle it, what could not be looked at, and in one line the rare cases of a fix that later reviews do not report. It names Linux where limits, sockets or streams change.
