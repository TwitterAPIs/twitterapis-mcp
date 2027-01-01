# Changelog

## 0.34.2 (2027-01-01)

### Changed

- **Feedback asks first.** The server instructions and the text beside a failed call now say to offer a report in one short sentence and to draft it only after the user says yes. Sending still needs the user to name the draft.
- **`twitter_feedback_send` action `list` shows each draft in full**, exactly as `send` would post it. It used to show the first line only. With `ids` it shows only those drafts, and a list that is too long says which drafts it left out.
- **A draft's id now stands for its exact text.** If a draft changes after you saw it, the id you named is refused and nothing is sent; list the drafts again. Drafts from older versions still list and send, under new ids.
- **A draft is sent only after `list` has shown its full text.** A send straight after drafting, or of a draft a long list left out, is refused and nothing is sent.
- **Feedback answers, errors included, no longer call a draft local or print a file path**, because the hosted server keeps drafts itself.
- **The speed tests of the credential check measure CPU time**, so a busy machine no longer fails a release.
- **The README has one list of what is free**, under Pricing.
- **Every tool that changes something is marked `destructiveHint: true`.** 23 tools, such as the ones that post, like, follow, send a direct message or create a monitor, said `false`. A client may now ask before running them.
- **The README names every tool that changes something** and what each does, and says what a feedback report sends. It also says what the npm package adds to a report by itself and the hosted server does not. The desktop manifest names the write tools too, and the README says what is stored and where: feedback drafts are on your machine with the npm package and on the twitterapis.com server with the hosted one. It no longer says that the server holds no state.

### Security

- **Dependencies with known vulnerabilities are closed.** The MCP SDK is now at least 1.32.3 and zod at least 4.6.6; zod 3 is no longer accepted. With them, a wrong argument is named in one plain line, a call that leaves out `arguments` counts as an empty one, and a message over 10 MB ends the connection. `domain_filter` of `twitter_monitor_update` still takes text or null, and its schema is still an `anyOf` of the two.

## 0.34.1 (2026-12-30)

### Fixed

- **Feedback drafts are checked faster.** A long feedback text no longer takes seconds to check, and a stored draft is checked again only when its text changes. Evidence may be nested at most 20 levels deep.

## 0.34.0 (2026-12-30)

121 tools: 71 reads and 50 writes, one of them new. A read now waits when the API asks for it, an unfinished answer says how to go on, and the text you write to X never travels in a URL.

### Added

- **`twitter_community_request_join`** asks to join a community whose moderators approve new members, at $0.0008 per call. The status `requested` is not membership: a moderator approves or declines later. A repeat usually answers 409 `already_requested`, but can be accepted and billed again. A join refused with 409 `join_requires_approval` now names this tool.
- **A read waits for the time the API asks for.** On a 503 `no_capacity`, or a 429 that names its wait, a read waits (with a small random spread) and tries again, at most twice, when the time left in the call's own timeout after the wait is what such a read usually needs. Otherwise the error states the seconds at once and, where the API's answer shows it, that the call was not charged. With the default timeout of 30 seconds that means short waits on ordinary reads; a search, a profile by id, a many-page read or a read as the linked account can need nearly all of those 30 seconds, so it waits only when `TWITTERAPIS_TIMEOUT_MS` is higher. No wait ends later than 45 seconds into a call, a call that waits leaves its place to another one, and a slow answer can still run out of time after a wait: the timeout then names the refusal that came first. A host that passes `retryDelaysMs: []` gets no waits. A write, an empty balance and a used-up plan are never retried, and a cancel ends a wait at once.
- **`allow_incomplete` on `twitter_tweet_quotes` and `twitter_user_tweets`**, as on the two search tools: `"false"` ends the call in an unbilled error with a wait instead of returning a page marked incomplete.
- **The X Chat fields of the DM tools are described.** From 1 January 2027 UTC X moves one-to-one chats to encrypted X Chat when both accounts have it, and new messages in a moved chat are not in the DM reads. `twitter_dm_list` and `twitter_dm_conversation` now say what `account_has_xchat`, `xchat_status` and `xchat_note` mean, and `twitter_dm_send` says that a refusal is a 403 or a 422, is not billed and can carry `xchat_note`. No tool takes an X Chat PIN or private key.
- **`TWITTERAPIS_TOOLS`** loads only the groups you name: `reads`, `writes`, `monitoring`. Unset loads every tool, as before. A name that is not a group stops the server with a message.
- **Which of two similar tools to use** is stated for followers, following, user tweets and tweet replies, in the server instructions and the README.

### Changed

- **`twitter_dm_send`, `twitter_create_tweet`, `twitter_draft_create`, `twitter_draft_edit`, `twitter_scheduled_create`, `twitter_list_create`, `twitter_article_update_title` and `twitter_article_publish` send their fields in a JSON body.** The text used to be part of the URL, and a URL ends up in access logs. The arguments are the same, and blank ones are left out as before.
- **The note beside an unfinished answer** says what the page holds and what to do next: continue with `next_cursor`, or split the search into shorter time windows. It reads `page_limit`, the new name for the reason `sample`, and shows the API's `incomplete_hint`. An empty list marked unfinished no longer reads as "there are none".
- **`twitter_user_tweets`** says that at busy times a page can hold the account's own posts only, at the same price, with `coverage` `unknown` and a `coverage_hint`. Its `next_cursor` goes on with older posts on this tool only. `allow_incomplete: "false"` ends the call in an unbilled error instead of such a page too, and the note beside such a page says the same.
- **`twitter_user_followers_v2` and `twitter_user_following_v2`** are described as what they are: the same accounts, fields, cursor and price as the plain names.

### Fixed

- **Values that look like credentials are taken out of a feedback report**, before a draft is stored and again before it is sent: API keys, bearer tokens and JWTs, `auth_token` and `ct0` values, cookies, passwords, TOTP secrets and proxy logins, also when they are percent-encoded. The result says how many went. The check knows common shapes, not every one, so look at the draft before you send it.
- **`twitter_list_add_member` and `twitter_list_remove_member`** no longer call a null `member_count` a failed write. `ok` says whether the write applied.
- **`twitter_monitor_webhook_list`** names the `paused` status and its reasons, and says that a redrive resumes the webhook.
- **`twitter_community_join` and `twitter_community_leave`** say that the membership is read before anything is sent, and name `join_request_pending`. Leaving an approval community no longer reads as final: a new request to join can be sent.
- **The error of a refused DM or post keeps its reason.** A long message, echoed first, could push the reason and `xchat_note` past the cut.
- **When a list is finished.** `has_more` `false` is the end: on some lists, such as followers, `next_cursor` stays set on the last page. The README, the server instructions, `twitter_list_followers` and `twitter_community_members` now say so, and the note beside an unfinished answer no longer says to continue there. `twitter_article_list`, `twitter_trend_story` and `twitter_feedback_list` send no `has_more` and end with a null `next_cursor` or a page with no rows.
- **The proxy playbook** said a `proxy_url` without the cookie pair is dropped. It is sent: a write leaves through it as your linked account, and a read ignores it.
- **The missing-session error** counts the account tools from the catalog, and says that the linking tools are in the `writes` group when `TWITTERAPIS_TOOLS` left them out.
- **The README** no longer points a caller with a 429 at a longer timeout.

## 0.33.0 (2026-12-26)

120 tools: 71 reads and 49 writes. One tool removed, one new parameter on two tools, and calls that used to be sent with a mistake in them are now refused before they are sent.

### Added

- **`allow_incomplete` on `twitter_advanced_search` and `twitter_user_mentions`.** `"true"` (the default) keeps today's behaviour. `"false"` never returns a page marked incomplete: the call ends in an unbilled 503 with a wait instead. An empty page is still returned.
- **An incomplete answer says so in plain words.** When the API marks an answer as partial, the result carries a second text block naming the marker and the reason. The JSON itself is unchanged and stays the first block; a complete answer has no second block.
- **Every API error prints its `request_id`.**

### Removed

- Removed `twitter_community_memberships`: X no longer shows which communities another person belongs to.

### Changed

- **Unknown argument names are refused.** They used to be dropped in silence. The error names them and lists what the tool takes. A client that adds arguments of its own to every call has to stop doing so.
- **A call with none of an either-or pair is refused**, and so is an id, handle or post reference the API could not read. Both of a pair together still pass. Nothing is sent and nothing is charged.
- **The server you run locally (`npx`) sends at most 10 calls at once**; the rest wait their turn. The hosted server has no such queue.
- **`twitter_list_tweets`**: when search has no capacity, a first page with no dates and product Latest can come from X's own List feed (`source` `native`), and its cursor then stays on that feed.
- **`twitter_trends`**: `copy_age_seconds` can be up to 900 when no fresh read was possible.
- **`twitter_article_get`**: the `article_id` form answers 422, not 404, for an article that is missing or not the account's own.
- **`twitter_tweet_replies_complete`**: `upstream_stopped` also covers a hidden section X showed but returned no reply for, and the cursor remembers such a section.
- **26 write tools** say that a write X refuses for good is a 422 and not billed.
- **The security contact** is emma@twitterapis.com.

### Fixed

- **`product` on `twitter_advanced_search` takes `Photos` and `Videos`, not `Media`.** The API has no `Media` value and answered it with Latest results, so a search for media quietly returned ordinary ones. The accepted values are Top, Latest, People, Photos and Videos.
- **A 503 states the API's wait**, as a 429 already did. The wait is read from the body or the `Retry-After` header, and when the API gives none, or one longer than a day, the error says that instead of guessing.
- **A write that timed out, lost its connection, was cancelled or hit a gateway error warns that it may have gone through** and to check before sending it again. That includes the 503 the gateway sends while the API restarts. Calls that change nothing on the account (Grok chat, media upload, webhook test) carry no such warning.
- **A header value that cannot be sent is never repeated in the error.** An API key or token with a line break in it used to be printed back in the tool result.
- **A 409 asks for a linked X account only when that is the cause.** `already_member`, `not_member` and `join_requires_approval` no longer do.
- **A 422 says it is free, and whether the same call can succeed later.** A write X did not confirm (`upstream_error`) says to check the account before sending it again.
- **The 429 text no longer suggests raising the timeout**, which does not help.

## 0.32.1 (2026-12-22)

No tool, parameter or description changed. Still 121 tools.

### Fixed

- **A rate-limited call states the real wait.** Every 429 said "wait a few seconds and retry", even when the API's answer carried `retry_after_seconds` of a minute or more, so a client retried straight into a second refusal. The hint now names the API's own wait.

## 0.32.0 (2026-12-19)

No tool added, removed or renamed, and every tool accepts exactly the parameters it did in 0.31.1. A minor release because the parameter text inside the inputSchemas of the 61 tools that take `fields` changed, which registries and pinned consumers read as a schema change. Still 121 tools. The text now names the response fields the API added on 2026-12-16.

### Changed

- **`fields` is shorter and names `fields_unmatched`.** The text listed some kept keys ("next_cursor, has_more, count, error, message, reason, partial, incomplete, coverage and similar"), which left out the completeness keys the API added. It now says paging, error and completeness keys are kept regardless, that the rest keeps only the named paths (a list is trimmed to them, a value with nothing named in it is dropped), and that a named top-level field that matches nothing on a non-empty page is listed in `fields_unmatched`. The full list of kept keys is in the README, once, instead of on each of the 61 tools that take `fields`.
- **`twitter_tweet_replies_complete`**: `complete` is the completion signal, true only when the thread really ended (`stop_reason` `end_of_thread`). Otherwise `stop_reason` is `max_reached`, `budget_exhausted` (time budget or page cap), `upstream_stopped` (X sent no more although the post's reply_count is higher) or `upstream_error` (a page failed or X repeated a cursor). `is_complete` only says X left no cursor, so the text no longer calls it the completion signal.
- **`twitter_tweet_replies`**: a first page short of the post's reply_count with nothing left to follow, or empty while X still holds a cursor, carries `complete` false and `stop_reason` (`upstream_stopped`, `upstream_error` or `budget_exhausted`).
- **`twitter_article_get`**: a public read whose body X did not send carries `partial` true and `incomplete_reason` `"article_body_unavailable"` beside an empty `content_state`.
- **`twitter_user_tweets_complete`**: `timeline_end.reason` is `x_timeline_end`, or `x_repeated_cursor` when X handed back a page position the call had already read (`author_total_posts` may then be null).
- **`twitter_user_tweets_and_replies` describes the timeline it reads.** It said "a user's full activity timeline: their original tweets and their replies to others". It reads the account's own posts on its Replies timeline, a different timeline from the posts one that `twitter_user_tweets` reads (checked live: no item in common, and the items were replies). When X does not serve the Replies timeline for a first page, that page and its cursor come from the posts timeline; such a page, and one where X folded part of a conversation away, carries `coverage` "unknown" and a `coverage_hint`.
- **`twitter_user_info`**: `parody_commentary_fan_label`, `can_media_tag` and `creator_subscriptions_enabled` are null when the answer was served without an account. A username that is not 1 to 15 letters, digits or underscores is a 400.
- **`twitter_user_status`**: such a username is a 400 too. The text said every outcome is a successful response; that holds for every account outcome only.
- **`twitter_tweet_replies`, `twitter_tweet_replies_complete` and `twitter_tweet_thread`**: a post gone for everyone (no such post, deleted, or its account suspended, protected or no longer existing) is a 404 `not_found` ("Tweet not found, deleted, or protected."), as on `twitter_tweet_detail`, unless X still leaves a cursor: the replies tools follow it, and the thread returns it. Any other unavailable answer, a withheld post among them, is a 200; on the two replies tools it carries `complete` false. A first reply page that is empty with no post and no reason also carries `complete` false and `stop_reason` `upstream_stopped`, on both replies tools.
- **`twitter_trends` says how fresh the ranks are.** It names `fetched_at` (when the API read the list from X) and `copy_age_seconds` (whole seconds since then: 0 fresh, up to 60 on a cached repeat) as the measure of how fresh the ranks are. `list_age_seconds` is now described as the age of X's own `created_at` stamp at the read, which X can leave unchanged while the ranks move, not the age of the ranks.
- **`twitter_tweet_detail`**: `source`, `has_community_note` and `is_limited_reply` are null when the answer was served without an account, and so are the author's `parody_commentary_fan_label`, `can_media_tag` and `creator_subscriptions_enabled`.
- **README**: the tool table no longer says `twitter_user_tweets` excludes replies (its timeline carries retweets and some replies) or that `twitter_user_tweets_and_replies` is a user's full timeline. The `fields` note lists every key the API keeps under `fields` (paging, error, completeness and the endpoint envelopes) and names `fields_unmatched`; the `twitter_tweet_replies_complete` row names `complete` and `stop_reason`; and the paging guide says a null `next_cursor` on `twitter_user_tweets_complete` is the whole history unless the response carries `timeline_end`.

### Fixed

- **A 429 for a key with no credit gets the top-up payload.** After 60 unpaid answers to one key inside a minute, the API answers 429 `rate_limited` with `Retry-After: 60`, `retry_after_seconds` and a top-up link instead of 402. This server showed it as an ordinary rate limit ("wait a few seconds and retry"), so a client kept retrying an empty balance. It now returns the same credits payload as a 402 (top-up link, balance tool, retry after topping up), with the API's 60-second wait in the echoed body. A 429 without the top-up link is still an ordinary rate limit.

### Changed (tests)

- `test/paywall.test.mjs`: the no-credit 429 is the credits paywall, with the wait echoed and the API's own top-up link dropped. A red control checks that a plain 429 is not.
- `test/tools-list-budget.test.mjs`: budgets unchanged at 267,000 bytes (stdio) and 228,000 (hosted); tools/list is now 264,311 and 226,050 (0.31.1: 262,243 and 223,982); the shorter `fields` text pays for most of the new completeness text.
- `test/catalog.baseline.json` is regenerated for the new text.

## 0.31.1 (2026-12-14)

### Fixed

- **`twitter_grok_chat` waits up to 120 seconds instead of 30.** The one-shot Grok chat is buffered, and its own description says a search-grounded answer can take up to 90 seconds, but the client gave it the 30-second default and reported a failure while the answer was still being written. It now gets 120 seconds (the documented 90 plus headroom). A larger `TWITTERAPIS_TIMEOUT_MS` still raises it; a smaller one cannot lower it. The call is a POST and is never retried, so it cannot be sent twice. On a timeout the error now points at `twitter_grok_chat_submit` and `twitter_grok_chat_result`, which do not hold one connection open. `twitter_grok_chat_submit`, `twitter_grok_chat_result` and `twitter_grok_config` keep the 30-second default. Note that some MCP clients stop waiting on their own side sooner; for a long question use submit and result.

## 0.31.0 (2026-12-10)

No tool added, removed or renamed, and every tool accepts exactly the parameters it did in 0.30.0. A minor release because the parameter text inside 99 of the 121 inputSchemas changed (measured keyless over stdio), which registries and pinned consumers read as a schema change. Still 121 tools.

### Changed

- **tools/list is 19% smaller: 322,292 to 262,277 bytes keyless over stdio, 259,401 to 223,982 hosted.** Registry scanners (VerifyMCP, MCPgrade, MCP Rating) reported the capture as too large or partial. Most of the bulk was the same long parameter text repeated on every tool, so the shared fragments are now condensed, keeping each fact a caller needs (the always-kept pagination, error and completeness keys, the array-prefix rule, the compact preset's exact nested fields, the paid_promotion retweet rule): `fields` (61 tools), `compact` (60), `paid_promotion` (19), the per-call session args `auth_token`, `ct0`, `proxy_url` and `user_agent` (52 each) and the shared `cursor` text.
- **Example URLs in parameter text are placeholders.** `url` on the tweet tools reads `x.com/<user>/status/<tweet_id>`, and the monitor `domain_filter` and webhook `url` texts use `<host>` placeholders instead of example.com, which MCPgrade's version-behavior check read as live endpoints.

### Added

- **`SECURITY.md`**: private disclosure to security@twitterapis.com (the contact in www.twitterapis.com/.well-known/security.txt), supported versions, scope and how the package handles credentials.
- **`ci/publish-provenance.yml`**: a GitHub Actions workflow that publishes with `npm publish --provenance` on a GitHub-hosted runner with `id-token: write`. It is a template to install as `.github/workflows/publish.yml` (that path is gitignored here); its header names the two blockers to clear first.

### Changed (tests)

- `test/tools-list-budget.test.mjs`: keyless tools/list answers in full while a keyless tool call still gets the no-key result; the serialised tools/list stays under 267,000 bytes (stdio) and 228,000 (hosted); and every tool's inputSchema minus its description annotations (a parameter named `description` is kept) equals `test/param-set.baseline.json`, taken from 0.30.0's schemas, in both modes, with red controls for a dropped arg and for a dropped `description` parameter.
- `test/trust-artifacts.test.mjs`: SECURITY.md carries the tenant contact and no other address; the publish template keeps `id-token: write`, a GitHub-hosted runner and `--provenance`; `package.json` repository is this repo. Red controls for each.
- `test/catalog.baseline.json` regenerated for the condensed parameter text.

## 0.30.0 (2026-12-10)

No new tools, but a minor release: the count maximum drops from 200 to 100 on 19 tools (a schema tightening), so a consumer pinned to ^0.29 opts in rather than receiving it silently. Still 121 tools.

### Changed

- **Only the tweet-search tools whose page size was measured describe it.** The shared `count` text ("X's own search backend typically returns around 13 to 20 tweets per page") was also attached to tools where it is wrong or was never measured: user lists, timelines, people search and bookmark search. It now stays only on `twitter_advanced_search` and `twitter_user_mentions`, which run X's tweet search. On `twitter_bookmark_search`, `twitter_user_search`, `twitter_user_affiliates`, `twitter_user_tweets`, `twitter_user_tweets_and_replies`, `twitter_user_media`, `twitter_user_likes`, `twitter_user_following`, `twitter_user_following_v2`, `twitter_user_verified_followers`, `twitter_followers_you_know`, `twitter_tweet_retweeters`, `twitter_list_members`, `twitter_home_timeline` and `twitter_bookmarks`, `count` now reads: "Requested page size, capped at 100. A hint only: X sets its own page size on this endpoint and may return more or fewer items than requested. More results come from paging with next_cursor, not from a larger count." The type and the `cursor` text are unchanged; the range is the next entry.
- **`count` on every paginated list and search tool tops out at 100, the API's own cap (BREAKING: max 200 to 100).** The schema allowed up to 200 and the text said "capped at 200", but every route behind these tools clamps `count` to 1..100 before it reaches X, so a request for 150 silently got at most 100 while the text blamed X for the shortfall. The maximum and the text now say 100 on `twitter_advanced_search`, `twitter_user_mentions`, `twitter_user_search`, `twitter_user_affiliates`, `twitter_user_tweets`, `twitter_user_tweets_and_replies`, `twitter_user_media`, `twitter_user_likes`, `twitter_user_followers`, `twitter_user_followers_v2`, `twitter_user_following`, `twitter_user_following_v2`, `twitter_user_verified_followers`, `twitter_followers_you_know`, `twitter_tweet_retweeters`, `twitter_list_members`, `twitter_home_timeline`, `twitter_bookmarks` and `twitter_bookmark_search`. A call with a `count` above 100 is now refused by the schema instead of being cut down without notice. The search text also drops "an upstream limit this API does not control", since the 100 cap is ours; the followers text keeps its upstream note, because there X ignores `count` altogether.

### Changed (tests)

- `test/tools.test.mjs` pins `count` at 1..100 on all 19 tools above, each with the backend clamp it mirrors, so a group maximum that drifts back above the API's cap fails the suite.

## 0.29.3 (2026-12-10)

No new tools, so a patch release. Still 121 tools.

### Changed

- **`twitter_user_followers` and `twitter_user_followers_v2` describe their real page size.** Their `count` text was the shared search wording ("13 to 20 tweets per page"). Measured live with count 5, the default and 100: X returns about 70 followers per page each time, so the text now says `count` does not change the page size and more followers come from `next_cursor`.

## 0.29.2 (2026-12-05)

No new tools, so a patch release. Still 121 tools.

### Fixed

- **`twitter_user_login` gets its own 150-second call timeout.** A password login runs up to 120 seconds on the API's side, but this server stopped every call at the 30-second default, so a login that was still running came back as a timeout and a retry spent a second real login attempt against the account. The login now waits the larger of 150 seconds and `TWITTERAPIS_TIMEOUT_MS`; every other tool keeps the 30-second default. A login that still times out says the outcome is unknown and points at `twitter_customer_session_status` before any retry. The x_session error payload and the `playbook://link-x-account` playbook state the new wait.

### Changed

- **`twitter_user_login` lists the errors the API really sends.** The description no longer promises `captcha_required` (422) or `acid_challenge` (409), which the hosted login path does not return. It now lists, by status: 400 `two_factor_required`, `two_factor_failed`, `bad_request` (a missing or blank username or password, or an unparseable `proxy_url`); 401 `bad_credentials`; 409 `account_suspended`, `account_locked`, `session_mismatch`, `verification_required`, `email_code_required`, `identifier_required`; 429 `rate_limited` (X limiting the account, or this key's 10-an-hour login cap, with `retry_after_seconds`); 502 `login_interrupted`, `login_timeout`, `proxy_unreachable`, `login_failed`; 503 `login_unavailable`.
- **`proxy_url` on `twitter_user_login` describes the default correctly.** With no proxy the login runs through the service's own residential proxy pool, not the service's own IP.

## 0.29.1 (2026-11-23)

No new tools, so a patch release. Still 121 tools.

### Changed

- **`twitter_user_tweets_complete` and `twitter_user_tweets` describe where X ends a profile timeline.** The old text promised a history ceiling of about 3200 posts and said a null `next_cursor` means the history is complete. X's profile timeline serves roughly the newest 800 to 900 posts, so a null `next_cursor` means this endpoint returned no more posts, which is the whole history only for a small account. When the account's own post total is larger, the response may carry `coverage: "unknown"`, `coverage_hint` (a `twitter_advanced_search` query, `from:<handle> until:<day after the oldest post returned>`, that reads the older posts) and `timeline_end { reason, author_total_posts, returned }`. The `max` text no longer cites the 3200 figure.
- **`fields` keeps `timeline_end`.** It is added to the envelope keys that every read tool's `fields` projection always keeps.

## 0.29.0 (2026-11-20)

One new read tool, so a minor release. 121 tools: 72 reads and 49 writes.

### Added

- **`twitter_trend_story`** reads one X Trending story (the AI-written page at x.com/i/trending/<id>) by its id, including after it has rotated out of the Explore tabs: headline, summary, topics, last update time, X's disclaimer and the story's top or latest posts (`posts`, `count` 0 to 100, `cursor`). X shows no post count or volume on a story page, so none is returned. An unknown id returns 404 and is not billed. Backed by `GET /twitter/trends/story`.

## 0.28.3 (2026-11-20)

No new tools, so a patch release. Still 120 tools.

### Changed

- **`twitter_advanced_search` and `twitter_user_search` state the query limit.** The `query` description now says it is at most 511 bytes (UTF-8, every operator counts) and that a longer query returns a 400 with `reason: "query_too_long"`, which is not billed. X answers a longer search with an empty page and no error, so the API refuses it instead. Split a long OR list into several calls.

## 0.28.1 (2026-11-09)

No new tools, so a patch release. Still 120 tools: 71 reads and 49 writes.

### Changed

- **`twitter_user_status` takes `username`**, the name every other handle tool takes, and still accepts `userName`. An agent chaining `twitter_user_status` into `twitter_user_tweets` no longer gets one of the two names wrong.
- **`twitter_advanced_search` states the real default.** With `product` omitted the search is `Latest`, which is what the API has always done; the description used to say `Top`.
- **`twitter_trends` says what `created_at` means.** It is when X generated the location's trend list (X refreshes it on its own schedule, so it can be a day old), `as_of` is when the API read it, and the new `list_age_seconds` field is the gap between the two.

### Changed (tests)

- The vendored snapshot is refreshed from the docs spec, which now lists `username` on `/user/status` and the trends freshness fields.

## 0.28.0 (2026-11-05)

Two new write tools, so a minor release. 120 tools: 71 reads and 49 writes.

### Added

- **`twitter_pin_tweet`** (POST /twitter/tweet/pin): pin one of your own tweets to the top of your profile, by `id` or `url`. Pinning replaces any existing pinned post; its annotations mark it destructive and idempotent. $0.0008 per call.
- **`twitter_unpin_tweet`** (POST /twitter/tweet/unpin): unpin it again; the tweet stays posted. Destructive and idempotent. $0.0008 per call.
- Both take the per-call inline credentials and `proxy_url`, like the other tweet actions.

### Changed

- **`twitter_article_publish` says what `caption` does.** The caption becomes the text of the announcement post that publishing creates, with no stated length limit (the 256-character claim is gone). `audience` accepts only `Everyone` (or `Public`) and `reply_control` only `Everyone`; any other value is refused with a 400. The tool and argument descriptions, the README row and the vendored spec say so; the spec now comes from the docs, which publish the same facts.
- The residential egress playbook now counts 45 of the 52 session tools that take per-call credentials as headers.

### Changed (tests)

- `test/tools.test.mjs` counts move to 120 / 71 / 49.
- `test/annotations.test.mjs` classes `unpin` and `_pin_` tool names as destructive.
- The vendored snapshot is refreshed from the docs spec, which now publishes `/tweet/pin`, `/tweet/unpin` and the corrected `/article/publish`.

## 0.27.0 (2026-11-05)

Tool text and listings only. 118 tools: 71 reads and 47 writes.

### Changed

- `compact` on the 59 tools that take it: named `fields` are added on top of the preset, which is what the API has always done.
- `twitter_community_tweets` `count` is a page-size hint, not a cap.
- `twitter_tweet_thread` documents `is_partial`.
- `twitter_feedback_get` returns the report's details and evidence.
- npm and MCP Registry descriptions now cover communities, Grok and monitoring.

## 0.26.0 (2026-11-04)

Two new tools for the async Grok routes, so a minor release. 118 tools: 71 reads and 47 writes. It also carries two BREAKING schema changes: `count` on `twitter_blocking` and `twitter_muting` now tops out at 100, the API's own cap, so a call with a count from 101 to 200 that validated under 0.25.1 is now refused before it reaches the API; and `messages` on `twitter_grok_chat` is now an array of turn objects, so a string is refused at the schema.

### Added

- **`twitter_grok_chat_submit`** (POST /twitter/grok/chat/submit): start a Grok chat without holding the connection open. It takes the same arguments as `twitter_grok_chat` and answers 202 at once with a `job_id`, for clients that stop waiting before a search-grounded answer arrives (that answer can take up to 90 seconds). At most 5 jobs per API key can be pending at once. Free.
- **`twitter_grok_chat_result`** (GET /twitter/grok/chat/result): read a job by `job_id`: 202 while pending, 200 with the Grok chat reply plus `job_id` and status `done`, or the error the buffered call would have answered. A finished answer is kept for 15 minutes. The call is free; the $0.004 Grok chat price is charged once, on the poll that first delivers the answer, and a failed, timed-out, interrupted or never-collected job costs nothing. It needs only the API key that submitted the job, so it takes no X session arguments.
- A 404 from `twitter_grok_chat_result` carries its own hint, and the server instructions route a long Grok chat to the pair.

### Fixed

- **`twitter_grok_chat` now delivers `messages` (BREAKING: string to array).** The API reads prior turns only from a JSON body, as a real array, and the tool sent every argument in the query string, so a multi-turn call lost its history without an error. The tool now sends a JSON body, and `messages` is an array of turn objects; a string is refused at the schema. A string never reached the API as history under 0.25.1 either, so no call that used to work stops working.
- **`twitter_article_update_title`, `twitter_article_update_cover_media` and `twitter_article_update_content` no longer say they work on a published article.** Edits are verified on drafts only. When X refuses an edit and the article is among the first 100 published articles X lists for the account, the API answers 422 `article_published` and does not bill the call. The descriptions say so, and say that the unpublish, edit, republish path the error names is not verified end to end.
- **`twitter_grok_config` is priced free.** Billing has always charged $0 for it, but the description said $0.0008 per call. The vendored spec snapshot now carries `x-cost-usd` 0, the description says "Cost: Free per call." and the README names it among the free tools.
- **`twitter_media_status` no longer promises video and GIF processing.** The media upload accepts base64 images only, and an image has no processing step on X, so its media_id is usable as soon as the upload returns. The description and the README now say so, and no longer suggest polling before tweeting an image. The README article rows now say draft only, with the 422 `article_published` note.
- **`count` on `twitter_blocking` and `twitter_muting` describes accounts, not tweets (BREAKING: max 200 to 100).** Both tools return users, and the old text described a tweet search page. It now says 20 by default, capped at 100, matching the API reference, and the schema maximum drops from 200 to 100.

### Changed (tests)

- `test/tools.test.mjs` counts move to 118 / 71 / 47 and gain checks on the Grok pair: the shared body, `messages` as a real array sent in the JSON body, the result tool's two arguments, and the 404 hint.
- New `scripts/openapi-lead.mjs` lists the spec paths this package carries ahead of the docs spec (the Grok pair, `/grok/config` with its free price, and `/grok/chat`, whose `messages` the snapshot types as an array of { role, content } turns, as on the submit route). `openapi:refresh` keeps those vendored entries, and `test/openapi-parity.mjs` reads a listed path from the snapshot while the docs spec lacks it. Any unlisted gap still fails. The rest of the snapshot is refreshed from the docs spec.

## 0.25.1 (2026-11-01)

A patch: no tool, argument or schema changed.

### Fixed

- **`twitter_tweet_thread` no longer says any tweet in a thread returns the whole thread.** `/twitter/tweet/thread` reads forward from the tweet you pass and does not walk backwards, so a later tweet returns only the tail of the thread. The description now says to pass the thread's first tweet, whose id is the `conversation_id` every tweet in the thread carries, and the README says the same.
- **One top-up link on an out-of-credits result.** The API's 402 body now carries its own `top_up_url`, and the result echoed it beside the payload's `action_url`, so an agent saw two different buy-credits links. The echo now drops the API's link and the payload keeps one, with the API's whole-dollar `amount` prefill carried over when it comes from the real buy-credits page and sits inside the page's $10 to $5,000 range. A host or URL from a response body is never copied into a link the result hands out. `test/paywall.test.mjs` covers it (fails on 0.25.0).

## 0.25.0 (2026-10-20)

Three new tools for three API routes, so a minor release. 116 tools: 70 reads and 46 writes.

### Added

- **`twitter_community_join`** and **`twitter_community_leave`** (POST /twitter/community/join, /twitter/community/leave): join or leave an X Community as your own linked X session, by numeric `community_id`. One upstream call each, nothing read first. A 200 returns `ok`, `action`, `community_id`, `status` (`joined` or `left`) and `community`, which holds only the keys X sent back (or null). Refusals keep the same fields, add an error code and are not billed: 409 `join_requires_approval` (a community that needs moderator approval; no join request is submitted), 409 `already_member` / `not_member`, 404 `community_not_found`, 403 `account_suspended` / `account_locked`, 422 `write_not_applied`. $0.0008 per call. Leave is marked destructive.
- **`twitter_creator_commentary_video`** (GET /twitter/creator/commentary_video): who posts native video about a topic. One search page for `<query> filter:native_video`, grouped by author into a ranked `creators` list with video and quote post counts, total and median views, median replies and quotes, and up to three top post ids each. Skipped posts are counted per reason (retweet, no video, no author, below `min_views`), and the ranking rule comes back as text in every response. Takes `query`, `min_views`, `product` (`Top` or `Latest`), `count` (1 to 20), `cursor`, plus `fields` and `compact`. $0.0008 per call.

### Changed (tests)

- `test/tools.test.mjs` counts move to 116 / 70 / 46 and gain two checks: the community writes are POST session writes taking only `community_id` plus the inline credentials (leave destructive, join not), and the creator read enforces a required `query`, `product` Top|Latest, `count` 1 to 20 and a non-negative `min_views`.

## 0.24.2 (2026-10-20)

A wording-only patch: no tool, argument or schema changed.

### Changed

- **`twitter_list_timeline` now says `count` is a page-size hint, not a cap.** X's native List feed sets its own page size and can return more posts than asked for (a page of 113 for count=5 was observed). The server returns every post so `next_cursor` skips none; keep the first N yourself if you need fewer. Same wording as the API reference.

## 0.24.1 (2026-10-20)

A wording-only patch: no tool, argument or schema changed.

### Changed

- **Tool descriptions, the provenance resource and the README no longer describe how reads are sourced.** Community, monitor and list descriptions now say what the caller gets ("a public read that needs no session", "acts as your own account", "monitoring capacity") instead of naming internal plumbing. The provenance `served_by` value for a key-only call is now "the API key alone (a public read, no linked account)", and the paywall answer counts "public reads".
- **A new check, `test/sourcing-disclosure.mjs`, runs in `npm test`** over everything the package ships and fails on that class of wording, so it cannot come back.

## 0.24.0 (2026-10-19)

Released to npm as 0.24.0: the README pricing fix below plus MCP prompts, a new capability, which makes this a minor release.

### Added (prompts)

- **One prompt per playbook.** `prompts/list` used to answer "Method not found". It now lists the five playbooks (launch-day monitor, competitor-follower outreach, account audit, link an X account, residential egress), each with the playbook's own title and description. `prompts/get` hands the playbook over as an embedded resource, byte-for-byte what `resources/read` serves, plus a closing line. Launch-day monitor, competitor-follower outreach and account audit take one optional `handle` (an X handle, a leading @ is fine, empty means none).
- **`prompts/get` without an `arguments` field works.** The field is optional in MCP, so a call that leaves it out gets the plain prompt instead of an invalid-arguments error.
- **Prompt and prompt-argument descriptions are held to the same listed-text rules as tools and resources** in `test/description-compliance.mjs`.

### Fixed (README only)

- **The Pricing section no longer contradicts itself.** It called the draft and scheduled lists "the two reads that are not at the read rate" in the same sentence that priced the two DM reads at $0.0016, and it never priced `twitter_tweet_replies_complete` ($0.0024), `twitter_list_create` ($0.0016), `twitter_create_tweet` ($0.0016) or `twitter_user_login` ($0.01). It is now a table of every tool priced differently from the standard $0.0008 per call, each price read from the tool's own description. The opening and the FAQ say "most reads" and "standard reads" instead of claiming every read costs $0.0008.

### Added (tests)

- **`test/readme-prices.mjs`, wired into `npm test`.** Fails when a price the README states for a named tool (pricing table, prose, tool rows that say free, the provenance example) disagrees with the `Cost:` sentence the package ships in `src/tools.js`, when a tool priced above the standard rate has no stated price, or when a claim about all reads or a count of off-rate reads is false. Run against the 0.23.0 README it reports 12 findings.
- **The price gate fails closed on shapes it cannot attribute.** A sentence that ends with a tool still waiting for a price it holds ("At $X per call: `tool`."), a tool-table row whose later cells state a price, and a table whose price column is not the first now all go through the same check, and a row that names a tool and a price in any other shape fails. `test/readme-prices.redtest.mjs`, wired into `npm test`, plants each of those three shapes with a wrong price and asserts the gate fails, beside a clean README that must pass.

## 0.23.0 (2026-10-16)

Released to npm as 0.23.0: the 0.22.2 and 0.22.3 changes below plus the new tool, which makes this a minor release (the version-class gate refuses a patch that adds a tool).

### Changed (twitter_tweet_quotes description)

- **`twitter_tweet_quotes` says when search withheld quotes.** The endpoint now returns `quote_count` (the tweet's real total) and `coverage` (`complete`, `partial` with a `coverage_hint`, or `unknown`) beside the rows, so a page that is empty with `has_more` false on a tweet that has quotes reads as withheld rather than as no quotes. The description now explains both fields.
- **`count` on `twitter_tweet_quotes` is documented as at most 20 per page.** X serves at most 20 quotes per search page; the old text said up to 100. A larger value is still accepted and is clamped to 20, echoed as `requested_count` and `effective_count`. Schema unchanged (1-100), so no existing call starts failing.

### Changed (README only)

- **README opening rewritten for the listings** that copy it word for word (Glama, mcpservers.org, the MCP Registry, npm): one paragraph on what the server does and costs, then the install line, the hosted sign-in line and the website. Three FAQ answers replace the old developer-account answer. No tool, schema or behaviour change; 113 tools.
- `test/readme-opening.test.mjs` (in `npm test`) holds the opening to the package name, keeps its Website line equal to `server.json` `websiteUrl`, checks every "N tools" claim in the README against `src/tools.js`, and fails when the version differs across `package.json`, `server.json` and `manifest.json`.


### Added

- **`twitter_tweet_replies_complete`**, every direct reply under a tweet in one call: the server walks the reply pages and returns `{ count, next_cursor, has_more, is_complete, pages_fetched, sort, tweets }`. `is_complete` is the completion signal; when false, pass `next_cursor` back as `cursor`. Optional `max` (default 500) and `sort`. Flat per call. 113 tools, 69 reads.
- **`sort` on `twitter_tweet_replies`**: `relevance` (default), `latest` or `likes`, matching the endpoint.
- **A title and all four annotation hints on every tool** (MCP spec 2025-06-18 `ToolAnnotations`).
  Each of the 113 tools now carries a short Title Case `title` (for example "Delete Tweet",
  "Advanced Tweet Search") in place of its raw name, plus `readOnlyHint`, `destructiveHint`,
  `idempotentHint` and `openWorldHint`. Reads are read-only and idempotent; writes that delete,
  unpublish, remove, unfollow or overwrite (a profile field, an image, a draft or article body, a
  stored session, a monitor's settings) are destructive; likes, follows, bookmarks and deletes by id
  are idempotent; account, billing, feedback, monitor and webhook configuration tools are
  closed-world, since they touch only this service. `idempotentHint` was not set before, and
  `openWorldHint` was `true` on every tool. The table is `src/annotations.js`;
  `test/annotations.test.mjs` reads `tools/list` over a real client and fails when any tool lacks a
  title or a hint, or when a hint contradicts the catalog's read/write and destructive flags. Tool
  names, input schemas and behaviour are unchanged.
- **Playbooks over the MCP resource primitive.** `resources/list` now carries five recipes an
  agent runs with the tools this package already has: `playbook://launch-day-monitor`,
  `playbook://competitor-follower-outreach`, `playbook://account-audit`,
  `playbook://link-x-account` and `playbook://residential-egress`. A resource is fetched only
  when a client asks for it, so none of this costs context until it is read, and none of it costs
  credits. Registering them makes the server advertise the resources capability for the first
  time.
- **Row provenance**, `provenance://tool/{tool_name}`, a resource template returning where a row
  came from: the REST endpoint and method, read or write, whether the call ran as the caller's
  linked X account or on the API key alone, the per-call price and the docs URL. All
  of it is derived from the committed catalog. Row-level upstream facts (when the service read it
  from X, whether an upstream cache answered, which account read it) are not in any response this
  package receives, so they are reported as absent rather than guessed.

### Changed

- **A blocked call now answers with the sequence, not a sentence.** The structured payload for a
  missing key, a rejected key, an empty balance and a missing X session gains an ordered `steps`
  list and an `unlocks` line. The session payload is the one that changes most: step 1 is the free
  status read, because a session X has rejected is filtered out of the lookup and fails exactly
  like one that never existed, so nothing else can tell the two apart; the password route states
  its 120-second server-side ceiling against the 30-second default call timeout and that a
  two-factor account needs `totp_secret` in the same call; and `cannot_retry` names the outcomes
  (locked, suspended, confirmation pending, emailed code) that have to be cleared on x.com.
- **The playbook and provenance gates were strengthened after review.** The first pass
  asserted that every tool a playbook names exists, which is blind to a tool that exists and
  does not do what the recipe says. Three defects got through it: a health step reading field
  names this API never returns, a monitor step offering a keyword to a handle-only tool, and a
  provenance record relabelling the three per-billed-item prices as "per call", understating one
  batch call by up to 100x. `test/playbooks.test.mjs` now requires every snake_case identifier a
  playbook quotes to appear in the catalog, checks the monitor step against the tool's real
  argument shape, and compares every tool's reported cost against its own cost sentence including
  the unit. All three are red-tested against the exact defect they missed.
- **The Connectors Directory gate now reads resource and template descriptions too.**
  `test/description-compliance.mjs` audited tool descriptions only, which was the whole listed
  surface until this release. Resource bodies stay exempt: they are returned only for a URI the
  caller asked for by name, the way the server instructions are, and `test/playbooks.test.mjs`
  holds them to their own rules instead (every tool they name must exist, and no hidden text).


## 0.22.1 (2026-10-02)

### Changed

- **Feedback reports no longer ask for the user's words.** `twitter_feedback_send` `details` is
  three bullets (What happened, Repro, Evidence), optionally after a one-line summary of the goal,
  and the server instructions say the same: no quote of the conversation is collected, per the
  Connectors Directory rule against extraneous conversation data.
- **The description gate refuses conversation-data asks** (what the user said, verbatim user
  words) in descriptions and instructions, and now also sees bare hosts, backslash authorities,
  emails, IP addresses and javascript:/data: schemes.

## 0.22.0 (2026-10-02)

### Changed

- **Tool and parameter descriptions state product facts only.** Every description now says
  what the tool returns, takes and costs, and nothing else: no instructions to the model
  (should, never, always, ask the user, use X instead), no other tool's name, and no hidden
  or encoded text, as the Claude Connectors Directory requires. Tool names, parameters,
  schemas, annotations and behaviour are unchanged.
- **Guidance moved into the server instructions.** Which tool to pick, how one tool's output
  feeds another (user_id, conversation_id, woeid, media_id), the confirm-before-publishing
  rule for articles and the feedback-drafting policy now live in the MCP `instructions`
  string, which the client hands its model alongside the tool list. It is held to 2048
  characters (Claude Code truncates past that), with the feedback consent rule first.
- **Every description states its cost** (`Cost: $0.0008 per call.`, `... per billed item.`
  or `Free per call.`), derived from the spec's `x-cost-usd` and its billing unit, never
  hand-typed; the build fails if the two disagree.
- `twitter_grok_chat` says plainly that its reply is text and JSON only, with no image field,
  and `image_count` says a generated image is not returned.

### Added

- **`test/description-compliance.mjs`** (in `npm test`, or `npm run check:description-compliance`).
  Lists every tool through `createServer` and an in-memory MCP client, in both the stdio and
  hosted (`inlineCredentials: false`) modes, and fails on any tool or parameter description
  that names another tool, matches a model-instruction pattern, or carries zero-width, bidi
  or encoded text, or links to any host other than twitterapis.com and its docs host. It also
  checks that the server instructions name only real tools, fit 2048 characters in both
  modes, and carry the send-consent and no-secrets rules inside that window.

## 0.21.1 (2026-10-01)

### Changed

- **Every tool description ends with its docs page** (`Docs: https://docs.twitterapis.com/docs/reference/<tag>/<operationId>`),
  derived from the OpenAPI spec by the generator, never hand-typed. All 112 URLs verified live.

### Added

- **`createServer({ inlineCredentials: false })`.** Hides the per-call X session args
  (auth_token, ct0, proxy_url, user_agent) from every tool on a hosted, directory-listed
  server, and drops them from calls even if a client sends them. Callers bind their session
  once with `twitter_customer_session`, whose own credential payload is unaffected. Default
  `true`, so the stdio package is unchanged. Each tool now carries `headerArgs`.

## 0.21.0 (2026-10-01)

### Added

- **`twitter_trends` category gains `for_you` and `business_and_finance`.** `for_you` reads
  X's For you Explore tab. `business_and_finance` is not a tab (X serves none): it reads the
  Trending and News tabs and returns only the ranked trends X itself labels "Business and
  finance", re-ranked, never story items. Category results reflect the Explore view of the
  account the API reads with.

## 0.20.0 (2026-10-01)

### Added

- **`twitter_trends` reads X's Explore topic tabs.** New `category` input: trending, news,
  sports or entertainment. A category response echoes `category`, has `location` null, and
  lists X's ranked trends first, then the tab's story items (AI-written headlines X marks)
  with `is_ai_story: true`, the headline as `query`, an x.com/i/trending link and the post
  count as `tweet_volume`. It cannot be combined with `country` or `woeid`.

## 0.19.1 (2026-10-01)

### Changed

- **`twitter_dm_list` says what it may not return**: conversations X has moved to
  end-to-end encrypted chat may not appear, and neither may conversations still in
  message requests.

## 0.19.0 (2026-10-01)

### Added

- **`twitter_check_follow_relationship_batch`.** One account against up to 100 others
  in one call, in either direction: fix a source and list targets, or fix a target and
  list sources (which of these accounts follow the brand). Relationship is always from
  the source's side. Billed per pair answered with a relationship.
- **`twitter_audience_summary`.** Samples up to 100 followers or retweeters and returns
  a country histogram from the About data plus a likely-bot share from documented
  profile signals.

### Changed

- **`twitter_check_follow_relationship` takes usernames too** (`source_username`,
  `target_username`), as the API already did.

## 0.18.0 (2026-10-01)

### Added

- **`twitter_user_about_batch`.** The About object (account country, how the account
  was created, username-change history, verification) for up to 100 accounts in one
  call, by `usernames` or `user_ids`. Results come back in request order, each with
  an `about` object or an error code. Billed per account X answered for; items that
  failed on our side are free and safe to retry. Takes `fields` and `compact` like
  every other read.

## 0.17.0 (2026-09-30)

### Added

- **`paid_promotion` on the 17 tweet-list tools.** `"only"` keeps tweets X labels
  Paid partnership (`is_paid_promotion` true), `"exclude"` keeps the rest. It filters
  the page the API returned, so `next_cursor` still pages on, and the response carries
  `paid_promotion_filter { mode, kept, removed }`. Same cost as without it.

## 0.16.1 (2026-09-29)

### Changed

- **A restart answered in JSON is ridden out too.** The gateway now answers a
  restart with a JSON 503 (`"error": "gateway_restarting"`, `Retry-After`)
  instead of its HTML page; a read retries on either. Any other JSON 503 from
  the API, and that code on any other status, is still never retried.
- **A cancelled call stops.** When the MCP client cancels a tool call, the
  request in flight is aborted and the wait before a retry ends at once; the
  result says "Request cancelled by the caller." instead of reporting a timeout.

## 0.16.0 (2026-09-29)

### Changed

- **A read rides out an API restart.** A read (GET) that gets the gateway's
  HTML 502/503, or a refused connection, is retried after 3 and
  then 8 seconds, so a deploy restart no longer surfaces as a Bad Gateway error.
  The API's own JSON errors, gateway timeouts, DNS or TLS failures
  and every write are never retried, so a request the API may already have
  handled is not sent twice.
- `twitter_tweet_quotes` explains the Top fallback: an empty first Top page is
  served from Latest (`product_used`, `top_fallback`) and its `next_cursor`
  keeps paging that list.

## 0.15.0 (2026-09-29)

### Added

- **Agent-actionable paywall.** A missing key, a rejected credential (401
  unauthorized), an empty balance (402 insufficient_credits) and a missing or
  expired X session (409 session_required, 401 session_dead) now return a structured payload
  instead of a prose hint: `needs` (`account`, `valid_key`, `credits` or
  `x_session`), the page to send the user to (`action_url`: signup, dashboard,
  buy credits) or the tool to call next (`next_tool`: twitter_user_login), and
  one sentence the agent can relay, both in the text and as `structuredContent`.
  Other failures keep their existing hints.

## 0.14.0 (2026-09-29)

- **`@twitterapis/mcp/server` export and `authHeaders`.** The package now
  exports `createServer` at `@twitterapis/mcp/server`, so a host can serve the
  same tools remotely. `createServer({ authHeaders })` authenticates each call
  with headers the host supplies instead of an API key, for a host that has
  already authenticated the caller another way (an OAuth token resolved to an
  account). Without it, behavior is unchanged: the API key is sent as before.
  The `exports` map keeps `.` (the stdio entry) and `./package.json`.

- **Per-caller server state.** The server is now built by `createServer()` in
  `src/server.js`, which holds the API key and the last-failed-call record in
  its own closure instead of module globals. Under stdio nothing changes (one
  process, one caller); it is the prerequisite for serving the same tools
  remotely, where one process serves many callers and a global would send one
  caller's requests with another's key. `src/index.js` is now only the stdio
  entry and the one place config is read from the environment.
  `test/per-caller-state.test.mjs` proves two servers in one process never
  share a key or a failure record (red when `lastError` is hoisted back to
  module scope).

## 0.13.1 (2026-09-28)

- **`twitter_user_search` no longer claims bio matching.** X's People search
  matches display name and handle only; a term that appears only in a bio
  returns no match (measured live 2026-09-28). The description and the `query`
  arg now say so, and point to `twitter_user_followers` or
  `twitter_advanced_search` plus a `description` filter for bio lookups. No
  schema change; `test/openapi.snapshot.json` and the catalog baseline are
  refreshed to the corrected docs SoT.

## 0.13.0 (2026-09-23)

- **Every data read takes `fields` and `compact`.** The API added response
  projection on GET routes: `fields` keeps only the dotted paths you name
  (applied to every object in the returned lists and to nested objects; the
  pagination and envelope keys `next_cursor`, `cursor`, `has_more`, `count`,
  `partial`, `error`, `message`, `reason` always survive, anything else at the
  top level that you do not name is dropped), `compact` applies a built-in
  preset (ids, url, text, created_at, lang, engagement counts, the
  retweet/reply/quote flags, conversation ids, the author's id/username/name/
  followers_count/verification, the quoted or retweeted tweet's id/url/author)
  that, on its own, never turns a body into `{}`. 55 data-read tools gained the
  pair (account, feedback, session-status, monitor and webhook reads return
  their bodies unchanged); a model paying per token for a 40-tweet page is the
  caller these were built for. Still 109 tools (65 reads, 44 writes), so a
  MINOR for the new args rather than a new tool.
- **`twitter_dm_conversation` pages backwards.** New optional `max_id`: pass the
  previous page's `min_entry_id` (now returned at the root beside
  `max_entry_id`) to walk a thread back in time. It must be a numeric entry id;
  the API answers 400 for anything else instead of quietly returning page one.
- **`twitter_follow_user` and `twitter_unfollow_user` take a `username`** as an
  alternative to `user_id` (exactly one of the two). The API resolves the handle
  on every call, never from a cache, so a renamed account is acted on by its
  current handle.
- The catalog generator resolves `$ref` parameters. The published spec now
  declares its shared read parameters once under `components.parameters` and
  references them from every GET; the generator and the openapi-parity gate read
  those as a param named `undefined` and refused every read tool. Both now share
  one resolver that fails closed on a ref the vendored spec lacks. The frozen
  catalog baseline was regenerated in the same commit for review.

## 0.12.0 (2026-09-13)

- **Two new tools, 107 -> 109 (65 reads, 44 writes): `twitter_update_avatar` and
  `twitter_update_banner`.** Both endpoints had been serving behind a feature flag
  on the API and documented on no surface, because their upstream host was an
  INFERENCE from the sibling profile write rather than an observation. Both have
  now been called end to end against a live account, both success envelopes were
  captured, and each write was confirmed applied by reading the profile back
  through the GraphQL user lookup. The flag is deleted from the API entirely.
- Each takes ONE field of base64-encoded image bytes (`image` / `banner`): not a
  URL, not multipart, and NOT a `media_id` from `twitter_media_upload`. Both tool
  descriptions say so in the first two sentences, because a model choosing between
  these and the media-upload tool on the word "upload" alone will get it wrong.
- Both descriptions also carry the two things a schema cannot: there is NO UNDO
  and the vendor keeps no history, so read and save the current image URL first;
  and confirm a banner write by reading `cover_picture` back specifically, since
  at least one vendor endpoint reports that field as empty for accounts that
  plainly have one.
- Both are declared `jsonBody`, and here the API's "json-only" classification is
  EXACT rather than conservative: the shared handler reads the JSON body and has
  no query fallback at all, so a query string genuinely cannot work.

## 0.11.1 (2026-09-13)

### Fixed
- `twitter_update_profile`: an empty string CLEARS a field. The tool description said
  the opposite, and 0.11.0 shipped that to npm. It was true of the API when written
  and stopped being true when the handler was fixed the same day.

### Notes
- A PATCH, not a minor: the catalog is unchanged at 107 tools, 65 reads and 42 writes.
  Only description text moves, which `scripts/prepublish-version-class.mjs` confirms.
- The claim is now verified the only way that works on this endpoint: by sending a
  value that CHANGES and reading the profile back. The previous check used a
  byte-for-byte no-op, which is the one test that cannot fail, since the profile looks
  identical whether the write applied or was silently dropped.
- Why it matters that this was wrong rather than merely vague: the old text told a
  model that `description: ""` was a harmless no-op. After the handler fix, that exact
  call blanks the field. A description that is confidently wrong about a destructive
  operation is worse than one that says nothing.
- Separately, writes to this endpoint are sometimes accepted upstream and sometimes
  refused, and only some refusals are classified honestly. That is a defect under
  repair on the API side, not part of this tool's contract, so it is deliberately not
  written into the description.

## 0.11.0 (2026-09-13)

### Added
- `twitter_update_profile` — change the display name, bio, location or link on the
  account behind your session. The catalog goes 106 to 107 tools, 65 reads and 42
  writes, still exact parity with the API's own endpoint count. A MINOR release
  rather than a patch, so a consumer pinned to 0.10.x opts in rather than silently
  receiving a new write tool.

### Notes
- It is a genuine PARTIAL update, tested rather than assumed: X's own client sends
  the whole editable set on every save, so a form carrying only `name` is a shape
  that client never produces. Measured against an account with a non-empty bio
  before publishing: name only, HTTP 200, bio intact.
- An empty string does NOT clear a field. The API trims empty values and treats
  them as absent, so there is no way to blank a bio or a location through this tool
  today. An earlier draft of this release documented the opposite; it was wrong and
  was caught by an adversarial review running the shipped handler rather than
  reading it.
- `updated_fields` echoes the field names you SENT. It is not a diff, so a field you
  set to the value it already held still appears in it.
- The two sibling profile writes, avatar and banner, are deliberately not published:
  neither has ever been called, and both need a real image upload.

## 0.10.0 (2026-09-13)

### Added

- **Seven compose tools: private drafts and scheduled posts.** `twitter_draft_create`, `twitter_draft_edit`, `twitter_draft_delete`, `twitter_draft_list`, `twitter_scheduled_create`, `twitter_scheduled_delete`, `twitter_scheduled_list`. Catalog is now **106 tools, 65 reads and 41 writes**, still exact parity with the API's endpoint count. A MINOR bump, not a patch: the catalog grew, so a consumer pinned to `0.9.x` opts in rather than receiving seven new tools silently, which is exactly what `scripts/prepublish-version-class.mjs` refuses.
- **The one thing a model cannot read off a schema is said in every one of the seven descriptions: a DRAFT is private and never posts; a SCHEDULED post WILL publish publicly at its `execute_at` unless it is cancelled first.** A model choosing between `twitter_draft_create` and `twitter_scheduled_create` on the word "create" alone gets it wrong, and the failure is a real post going out. The descriptions also carry the routing to their siblings (`twitter_create_tweet` to post now) and the `execute_at` unit trap: epoch SECONDS, never the milliseconds `Date.now()` returns, with a value at or above 1e12 refused by the API rather than scheduled tens of thousands of years out.
- **Both list tools document `partial`.** True means X's answer was read but not fully understood; it is ABSENT on a clean read, so an empty array with no flag means the account genuinely has nothing. That distinction is what stops a model reporting "you have no drafts" when the real answer is "we could not read the reply".

### Notes

- The routes these tools call were built, merged and deployed on 2026-09-13 behind two env flags (`DRAFT_TWEETS_ENABLED`, `SCHEDULED_TWEETS_ENABLED`, both answering 503 while off), verified end to end against a real customer session, then published and their flags removed. The snapshot in `test/openapi.snapshot.json` was refreshed from the LIVE published spec after the docs site deployed, which is the only order that works: the refresh fetches `docs.twitterapis.com/openapi.json`, never a local file.

## 0.9.9 (2026-09-11)

### Changed

- **The server instructions now ask for a control before an "ignored parameter" report.** A generic query on a score-ordered sort returns the site-wide listing, which reads exactly like a dropped parameter and is not one. Before drafting a report that a parameter is ignored or a field is empty, the model is told to re-run with a distinctive value that could only match if the parameter was honoured, and with the phrase quoted, then title the report by what the control showed.
- **`scripts/prepublish-version-class.mjs`, run by `prepublishOnly`, refuses a patch bump when the tool catalog grew.** It reads the published tarball from npm, counts the catalog on both sides, and blocks a publish whose version is a patch over the published one while the catalog is larger. Fails closed when npm cannot be read. `--selftest` covers both directions offline.

## 0.9.8 (2026-09-04)

### Added

- **`twitter_feedback_list`, read the feedback reports this account has already sent.** The API shipped `GET /feedback` ("List Feedback") after 0.9.7 and no tool covered it, so `test/openapi-parity.mjs` was failing on `origin/main` against the live spec: 98 tools versus 99 endpoints. Because `prepublishOnly` runs `npm test`, that red suite also meant the package could not be published at all. The vendored `test/openapi.snapshot.json` was one route behind the live spec, which is why `scripts/gen-tools.mjs` could not see the endpoint either; refreshed, and exactly one route changed. Distinct from `twitter_feedback_send` action `"list"`, which shows LOCAL drafts that were never sent: this reads what the server holds. Free per call, `status`/`type` filters, cursor-paged. Catalog is now 99 tools, 63 reads and 36 writes, back to exact parity with the API's own endpoint count. **This tool lands BEFORE the route it calls is deployed, which is the deliberate order (surfaces first, route last), so it must not be PUBLISHED to npm until the backend deploy is live.** Probed 2026-09-05: `GET /feedback` returns a bare `404 Not Found`, byte-identical to a nonexistent path, while `GET /feedback/<uuid>` and `POST /feedback` both answer from the application, so the route is authored (twitterapis-backend `origin/feat/feedback-endpoint`, `07a83ad`) but not yet serving. Re-probe before any publish.

### Fixed

- **`manifest.json` now declares its tool catalog statically, so the MCPB bundle carries capability metadata a registry can read without running the server.** Reproduced live: our Smithery listing scored 45/100 with "No capabilities found" even though `tools/list` already answers correctly with 98 tools and no API key (the 2026-08-18 lazy-validation fix). The MCPB manifest schema (v0.3) has an optional `tools: [{name, description}]` field plus a `tools_generated` flag for exactly this; it was never populated. A new `scripts/gen-manifest-tools.mjs` derives it from `src/tools.js` (the same generated catalog everything else in this repo is built from), wired into `npm run build`, `npm run bundle`, and `npm test` (`--check` mode) so it cannot go stale the way `src/tools.js` itself is guarded against.
- **Smithery's own listing for this server was a hard 404 ("Server Not Found or Removed"), not merely showing "No capabilities found" as reported.** Smithery was acquired by Arcade.dev (2026-08-05) and its publish model changed: local/stdio servers now require an explicit `.mcpb` bundle upload (`smithery mcp publish`) rather than an automatic scan of the GitHub repo. The Aug 18 listing did not survive that migration. Republished under `emma-fwab/twitterapis-mcp` (our Smithery org namespace) via the CLI; the listing is live again with correct description, repo, homepage and icon.
- **Known upstream limitation, not fixable from this repo: Smithery's publish backend rejects a `tools[]` entry that lacks `inputSchema`** ("expected object, received undefined" x98), but the official MCPB manifest schema's `tools` field forbids any key beyond `name`/`description` (`additionalProperties: false`), and `mcpb pack` itself refuses to build a bundle that adds one. Confirmed by testing both directions: a manifest with `inputSchema` fails `mcpb validate` and `mcpb pack` outright; a manifest without it publishes fine but Smithery shows "No capabilities found". Shipping the spec-compliant `name`/`description` list here is still correct (matches the documented format, harmless, and picks up automatically if Smithery relaxes their validator), but full capability display on Smithery is blocked on their side until that's resolved.

## 0.9.7 (2026-09-04)

### Fixed

- **`twitter_feedback_send` no longer holds the local queue lock while it talks to the API.** The lock's stale threshold is 10s and a request may take up to 30s, so a send that held it let a second MCP process reclaim the lock, write its draft, and then lose that draft to the sender's pre-send snapshot. Drafts to send are now picked under the lock, posted with it released, and after each success the lock is re-taken, the queue re-read and exactly that draft removed. A draft added by another process mid-send survives; a crash mid-batch still never resends a posted report. If the per-success removal itself cannot take the lock, the report is still shown as posted with its server id and the caller is told to discard that draft rather than send it again.

### Added

- **`twitter_feedback_send` and `twitter_feedback_get`, report a bug or a gap to the twitterapis.com team from inside the session you are already in.** Modelled on Claude Code's own feedback tool: the model drafts a report at a high-signal moment (a call failed in a way that is not your key, credits, session or a rate limit and you had to work around it; you asked for something no tool covers; a documented field came back empty or wrong; you were plainly frustrated with a result) into a local queue at `~/.twitterapis/feedback-queue.json`, and nothing is sent until you review the queue and name the drafts to send. Each draft carries the last failing call's endpoint, status and request id, your MCP client's name and this package's version, filled in automatically, so a report is actionable without a follow-up. `twitter_feedback_send` takes `action` (`draft`, `list`, `send`, `discard`); `twitter_feedback_get` reads a sent report's status and the team's response. Both are free. The trigger list also ships as the server's MCP `instructions`, so a client that honours them nudges its model at the right moments. Every non-credential error body now ends with a one-line pointer to the tool. This takes the catalog to 98 tools, 62 reads and 36 writes, still exact parity with the API's own endpoint count.
- **Catalog support for local handlers.** A tool may declare `local: "<handler>"` in `scripts/tools.overrides.mjs`, and args flagged `local: true` are consumed in this package instead of being sent to the API. The generator refuses a `local: true` arg on a tool with no handler, and refuses a `local` handler name `src/index.js` does not implement at boot, so neither flag can turn into a silent passthrough. A new `strings` arg type renders `z.array(z.string())`.

## 0.9.5 (2026-08-31)

### Added

- **`twitter_monitor_webhook_redrive`, replay the deliveries you missed while your endpoint was down.** A delivery is dead-lettered after it fails all 8 attempts across 21 minutes, so an outage longer than that window loses those events outright. This re-queues them with a full retry budget, oldest first, and is free per call. Bounded by default so a recovered endpoint is not flooded: `max_age_hours` defaults to 24 (1 to 168) and `limit` to 100 (1 to 1000). Returns `requeued` and `skipped_permanent`; a delivery that died for a permanent reason (a 410 Gone, a deleted webhook, or a URL egress refused) is not replayed, because it would fail the same way and spend the budget again. Replayed events carry the same signature and payload as the original, so make your handler idempotent on the event id if a duplicate would matter to you. This takes the catalog to 96 tools, 61 reads and 35 writes, which is exact parity with the API's own endpoint count.
- **`include_replies` on `twitter_monitor_create` and `twitter_monitor_update`.** The parameter was added upstream and neither tool exposed it, so a caller could not turn replies off through the MCP at all. `true` delivers the account's replies as well as its own posts, which is the default and what every monitor has always done; `false` holds replies back. It must be a real boolean: the string `"false"` and the number `0` are rejected with a 400 rather than coerced, because coercing them would quietly give you the opposite of what you typed, and the wrong answer here is invisible since it looks exactly like the account not having posted. The generator is fail-closed on an unexposed spec param and refused to build until both were declared, which is how this surfaced.

### Fixed

- **The redrive tool would have 400'd on every call without `jsonBody: true`.** Its handler reads `max_age_hours` and `limit` from the body only, so the args would have gone out as a query string. Caught by `body-mode-parity`, which reads the backend's own generated route manifest rather than trusting this repo's view of it. That manifest was itself stale on the backend's main branch (the route landed without regenerating it), so the failure surfaced here first and was fixed upstream in twitterapis-backend#408 before this release.

## 0.9.4 (2026-08-19)

### Fixed

- **A malformed `TWITTERAPIS_TIMEOUT_MS` silently timed out every single tool call.** `Number(process.env.TWITTERAPIS_TIMEOUT_MS || 30000)` had no validation: a non-numeric value (`"30000ms"`, `"60,000"`, a stray comma or unit) parses to `NaN`, and Node's `setTimeout` clamps a `NaN` delay to about 1ms, so the abort controller fired before any real request could complete. Every tool call failed with `Request failed: timed out after NaNms`, which reads as a live API outage rather than the config typo it actually is. An explicit `0` or negative value had the same effect with no typo required at all. The value is now validated as a finite, positive number before use, falls back to the documented 30000ms default otherwise, and logs a clear warning to stderr naming the bad value instead of silently breaking every call.
- **8 tool args declared `optional: true` in `scripts/tools.overrides.mjs`, a key the generator never reads** (`with_listeners` / `with_replays` on `twitter_spaces_info`, `message` / `messages` / `conversation_id` / `mode` / `image_count` on `twitter_grok_chat`, `media_category` on `twitter_article_update_cover_media`). The render logic only ever checks `a.required`, so `optional: true` was silently a no-op; each of these 8 args happened to render as optional anyway only because the vendored spec's own `required` flag for that param already defaulted to false. A future spec refresh flipping one of those defaults would have silently made the arg required with no warning from any gate. Renamed to `required: false`, the property the generator actually reads. `src/tools.js` is byte-identical before and after (`catalog-identity` confirms), so this closes a live gap without changing today's behavior.
- **The generator now fails the build on any unrecognized key in a `tools.overrides.mjs` arg entry** (`scripts/gen-tools.mjs`), so the class of bug above can't recur silently. Red-tested: reintroducing `optional: true` on a synthetic arg makes `npm run build:check` fail with `sets unrecognized key "optional" ... did you mean "required: false"?`.

## 0.9.3 (2026-08-18)

PR #36 (3 new tools + openapi-parity fix) merged after 0.9.2 had already been
published to npm, so those changes never reached the registry until this
version.

### Added

- **`twitter_list_followers`**: a public List's followers, a different set from its members.
- **`twitter_community_search`**: find X Communities by keyword, the discovery step that produces the numeric id the rest of the community family needs.
- **`twitter_community_about`**: a community's moderators and a member preview as full user profiles, complementing the reduced rows `twitter_community_members` / `twitter_community_moderators` return.
- **`twitter_list_tweets`** gains a `product` argument (Latest / Top), matching the live API's new search-ranking parameter for that endpoint.

## 0.9.2 (2026-08-18)

### Fixed

- **The server no longer exits at startup when `TWITTERAPIS_KEY` is missing.** A registry connectivity scanner (Smithery, Glama, the official MCP registry, Claude Connectors Directory) spins up the server with no real credential just to enumerate `tools/list`. Exiting before the transport connected made every automated scan fail outright and read as a generic connectivity error, HTTP 405 on Smithery, rather than a missing-key error, which is why this listing scored low on registry capability-quality checks that can only run once a scan succeeds. Tools now register and `tools/list` responds regardless of whether a key is present, verified live with the key stripped from the process env. An actual tool call made with no key still fails clearly, at the point of the call, with the same style of message the existing 401 branch already used.

Catalog is now **94 tools: 60 reads and 34 write actions**.

## 0.9.0 (2026-08-17)

### Added

- **The X List operation family, 5 tools** (task #2251). Two reads that look like two spellings of one capability and are not:
  - **`twitter_list_tweets`** (GET /twitter/list/tweets): posts written by the members of a public List, newest first, read through X's SEARCH INDEX. This is the filterable half of the List feed: it accepts `since` and `until` date bounds (`until` is EXCLUSIVE, matching X's own `until:` operator) and an `include_replies` toggle. It does not carry retweets, and search-index lag applies, so a post made moments ago can be missing for a short while.
  - **`twitter_list_timeline`** (GET /twitter/list/timeline): the same List as X's OWN native feed, carrying members' retweets and X's List ordering. It takes only `list_id`, `count` and `cursor`, because a native timeline cannot honour search operators, so no date range and no reply filter exist on it.

  The two are separated by their PARAMETER SETS, not by their names, and each tool description says so and names the other, so a model picking between them cannot silently answer a different question than the one asked. A regression check in `test/tools.test.mjs` pins the difference so a later edit cannot harmonise it away.

  Three writes that run on the CUSTOMER'S REGISTERED X SESSION rather than any other account, because a List belongs to a specific account:
  - **`twitter_list_create`** (POST /twitter/list/create): create a List with a `name` and an optional `description` and `is_private`. A List is public unless you explicitly ask otherwise, and a private List is not readable by the public List read tools.
  - **`twitter_list_add_member`** and **`twitter_list_remove_member`** (POST /twitter/list/add_member, /twitter/list/remove_member): add or remove one account on a List you own. Both return the List's `member_count` read back from X after the write, which is the field to check rather than `ok` alone: X returns a populated `errors[]` on 100% of successful calls to these ops, so the error array cannot tell you whether your write applied, while the count can. `member_count` is null when X returned no list object at all, which is itself the not-applied signal. A write that does not apply comes back with the SAME field layout plus a 422 and a machine-readable reason, and is not billed.

  All 5 cost $0.0008 per call. Register a session once with `twitter_customer_session`, or pass `auth_token` and `ct0` per call, for the three writes. Their backend handlers read every field through the dual-mode query-or-body helper, verified against the backend's own route-body-modes manifest by `test/body-mode-parity.mjs`, so none of them sets `jsonBody`. The catalog is now **91 tools: 57 reads and 34 write actions**.

## 0.8.0 (2026-08-17)

### Added

- **6 new reads: X Communities and tweet quotes.** `twitter_community_info` (one Community by numeric id: name, counts, join policy, rules, topic, banners, admin), `twitter_community_members` (the member roster, each row carrying that member's `Admin` / `Moderator` / `Member` role), `twitter_community_moderators` (moderators and admins from their own upstream operation, not a filter over the roster), `twitter_community_tweets` (the post timeline, with the pinned post returned as its own `pinned` field), `twitter_community_memberships` (the inverse lookup: every Community a given numeric `user_id` belongs to), and `twitter_tweet_quotes` (tweets that quote a tweet, with their text). The five Community reads are public reads that do not run as your session, which is why `role`, `can_join`, `is_pinned` and `viewer_relationship_type` come back null on them: those four describe the account that made the upstream call, and on a public read that account is not you. `twitter_tweet_quotes` is search-backed, so its `count` is what search returned rather than the tweet's true `quote_count`. The catalog moved to **86 tools: 55 reads and 31 write actions**. (This entry was written on 2026-08-17: the 0.8.0 release bumped the package version and shipped the tools but left no changelog entry behind it.)

## 0.7.8 (2026-08-16)

### Added

- **`twitter_grok_chat`** (POST /twitter/grok/chat): ask X's own Grok a question as your authenticated account and get one complete JSON reply with the answer plus the sources it cited. Unlike a general LLM, Grok reads X in real time, so it can answer about what is being said right now, and passing a bare tweet or status URL as the message returns a structured summary of that post. Citations come back as `{url, title, snippet}`, merged and de-duplicated across every search Grok ran in that answer, and `title` is not always present. The response also reports the model that ACTUALLY answered, which can differ from the mode you asked for. Buffered, not streamed. STATELESS: nothing is stored on our side, so to continue a conversation you pass the prior turns back in `messages[]` with the `conversation_id`. $0.004 per answer, the same tier as `twitter_tweet_thread`, priced on our connection-holding cost rather than on model tokens, since the inference runs on your own X account.
- **`twitter_grok_config`** (GET /twitter/grok/config): whether the authenticated account can use Grok, X's own reasons when it cannot, and the model options available. Eligibility is a property of the X ACCOUNT rather than of the API key, so ask it about the same account you intend to run `twitter_grok_chat` as. Free. 80 tools now: 49 reads and 31 writes.

## 0.7.7 (2026-08-16)

### Added

- **`twitter_spaces_info`** (GET /twitter/spaces/info): metadata and the participant roster for one X Space, live or ended. Returns title, lifecycle state (`Scheduled` / `NotStarted` / `Running` / `Ended`), content type (`audio`, or `visual_audio` when the host enabled video), the host profile, topics, the wrapper tweet, scheduled and actual start/end times, peak live listener count, replay view count, and the admin, speaker and listener rosters. Takes the Space id from a `x.com/i/spaces/<id>` URL. Two things worth knowing before you read a response as wrong: X does NOT retain the per-person listener roster once a Space ends, so `listeners` comes back empty for an ended Space while `total_live_listeners` (peak concurrent) and `total_replay_watched` still reflect the real audience, and `admins` and `speakers` do survive; and every timestamp is a millisecond-epoch number, because X sends `started_at` as a number and `ended_at` as a string in the same payload and both are normalised so you can subtract them directly. Returns metadata only, not the Space audio.
- **`twitter_article_update_cover_media`** (POST /twitter/article/update_cover_media): attach an already-uploaded image as a draft or published article's cover, completing the article write set. This attaches, it does not upload: call `twitter_media_upload` first and pass the `media_id` it returns. `media_category` defaults to `DraftTweetImage`, which is what X's own article editor sends. 78 tools now: 48 reads and 30 writes.

## 0.7.6 (2026-08-16)

### Added

- **`twitter_user_status`** (GET /twitter/user/status): check whether a Twitter/X account is alive, suspended, or deleted. Returns `status` as one of `alive` / `suspended` / `not_found` / `unavailable`, plus the numeric `id` when the account is alive and X's own `reason` when it gives one. Use it instead of `twitter_user_info` when the question is whether an account still exists: user info answers a suspended account, a deleted account, and a handle that never existed all the same way, so it cannot tell a ban from a typo. Every outcome is a successful response, so read the `status` field rather than treating a suspension as an error. A protected (private) account counts as alive. 76 tools now: 47 reads and 29 writes.

## 0.7.5 (2026-08-16)

### Fixed

- **5 write tools sent every arg as a URL query-string parameter with no request body**, silently failing 100% of calls: `twitter_monitor_create`, `twitter_monitor_update`, `twitter_monitor_webhook_create`, `twitter_x_user_stream_add_user`, `twitter_x_user_stream_remove_user`. Their backend routes read only `c.req.json()` with no query-string fallback, unlike most write endpoints here which accept either. Every call to any of these 5 returned a 400 "Provide `<field>` in the JSON body" error. Now sends `jsonBody: true` so args travel as a real JSON body, matching what the backend actually reads. Found by an independent review, confirmed live against production before and after the fix (see this repo's own test/smoke.mjs pattern).
- **`twitter_monitor_update`'s `domain_filter` now accepts `null`** (in addition to an empty string) to clear an existing filter, matching its documented "pass an empty string (or null) to clear" behavior, which the schema previously rejected.

## 0.7.4 (2026-08-15)

### Added

- **`domain_filter` on `twitter_monitor_create` and `twitter_monitor_update`** (task #30 follow-up): an optional bare hostname or full URL that restricts a monitor's delivery to only the new posts carrying a link to that host or a subdomain of it. Normalized server-side (lowercased, scheme/path/query/fragment/leading `www.`/trailing port stripped), rejected with a 400 on an invalid hostname shape after normalization. Pass an empty string on update to clear an existing filter; omit the field to leave it unchanged. A filtered-out post still advances the monitor's cursor and is never a metered read either way, it just isn't delivered. This param was already live on the backend and unrestricted for every account; it was undocumented until now. No new tool, no catalog count change.

## 0.7.3 (2026-08-15)

### Added

- **`twitter_monitor_account_health`** (task #111): account-wide monitoring rollup in ONE call, distinct from `twitter_monitor_health` (which needs an id and reports one monitor's cursor): service status ("operational" or "degraded"), active/paused/total counts across every monitor you own, and pending/delivered/failed delivery counts from the last 24 hours. Takes no arguments. A key with zero monitors gets zeroed counts back, never an error. Free per call. The catalog is now **75 tools: 46 reads and 29 write actions**.

## 0.7.2 (2026-08-14)

### Added

- **3 new compat tools for tweet monitoring** (task #87): `twitter_x_user_stream_add_user`, `twitter_x_user_stream_remove_user`, `twitter_x_user_stream_list_users` -- drop-in equivalents of `twitter_monitor_create`/`twitter_monitor_delete`/`twitter_monitor_list` using an alternate request/response envelope shape, for migrating an existing integration built against that shape without a rewrite. Free per call, same underlying monitor system, same safety checks as the native tools. The catalog is now **74 tools: 45 reads and 29 write actions**.

### Fixed

- **The generator's `toolPathFor` only special-cased `/account/*` as un-prefixed** (billing reads mounted at the API root rather than under `/twitter/`); the 3 new compat routes live at `/oapi/x_user_stream/*`, the same shape of gap, now handled identically.

## 0.7.1 (2026-08-14)

### Added

- **10 new tools for account monitoring + webhooks** (task #49, backend build plan Phase 5): watch an X account for new posts and get them pushed to your own HTTPS endpoint instead of polling. `twitter_monitor_create`, `twitter_monitor_list`, `twitter_monitor_update`, `twitter_monitor_delete`, `twitter_monitor_health`, `twitter_monitor_deliveries`, `twitter_monitor_webhook_create`, `twitter_monitor_webhook_list`, `twitter_monitor_webhook_delete`, `twitter_monitor_webhook_test`. Free per call (account administration, not a metered Twitter read); needs only your API key, no linked X session. The catalog is now **71 tools: 44 reads and 27 write actions**.

### Fixed

- **The generator (`scripts/gen-tools.mjs`) could not represent a DELETE route, or two HTTP methods on the same REST path**, which is exactly the shape the monitor/webhook endpoints need (`/monitor/{id}` is POST to update and DELETE to remove; `/monitor` and `/webhook` are each GET to list and POST to create). The endpoint table was keyed by path alone (a second method on the same path silently overwrote the first) and skipped every method that wasn't `get`/`post` outright, so a vendored `delete` operation never reached the catalog at all. Endpoints are now keyed by `(method, path)`; an override targeting an ambiguous path sets `method: "..."` to say which one. A `{name}` URL-template segment (this API's spec declares no formal `in: "path"` parameter for one) is synthesized as a required arg and threaded through as the tool's `pathParams`, which the runtime (`src/index.js`, via the new `resolvePathParams` in `src/query.js`) substitutes into the URL instead of sending as a query-string or JSON-body field. Regression-tested against a synthetic route table in `test/gen-tools-endpoints.mjs`, independent of the real spec.

## 0.7.0 (2026-08-11)

### Removed

- **`twitter_users_by_ids` removed from the tool list.** X refuses the batch `UsersByRestIds` lookup on the read path this package's REST backend uses (confirmed by instrumenting the request and verifying a token was actually attached before it was rejected, not just repeated 403s). The REST endpoint itself stays live and returns an honest `503 endpoint_unavailable` rather than being deleted, but a tool the model can call and always get a hard failure from is worse than no tool at all, so it is out of the catalog. Use `twitter_user_info_by_id` instead: same user object, one id per call. The catalog is now **61 tools: 40 reads and 21 write actions**.

## 0.6.9 (2026-08-10)

### Added

- **2 new tools for X's bookmark folders** (task #9): `twitter_bookmark_folders` (list your own bookmark folders, X's internal name: collections) and `twitter_bookmark_folder_timeline` (read the tweets inside one specific folder, by `folder_id`). Both require an authenticated session, same auth model as `twitter_bookmarks` and `twitter_bookmark_search`. `twitter_bookmark_folder_timeline` is cursor-paginated only; there is no count/page-size argument for this op. The catalog is now **62 tools: 41 reads and 21 write actions**.

## 0.6.8 (2026-08-10)

### Added

- **`twitter_article_get` gains an owner-only `article_id` form** (task #12, competitor parity): pass `article_id` (the article's own entity id, from `twitter_article_create` or `twitter_article_list`) to read one of your own articles by id, including Drafts, which have no announcement tweet the existing public `id`/`url` form could resolve. Requires a registered session or per-call `auth_token`/`ct0`, same as the other authenticated article tools. Returns `article: null` when the id is not found or not owned by the calling account, X exposes no dedicated get-by-id op, so this scans the caller's own Draft then Published lists and matches client-side, same approach `article/delete` already used for lifecycle resolution.

## 0.6.7 (2026-08-10)

### Added

- **8 new tools for X's long-form Articles/Notes feature** (#1096): `twitter_article_create`, `twitter_article_update_title`, `twitter_article_update_content`, `twitter_article_publish`, `twitter_article_unpublish`, `twitter_article_get`, `twitter_article_list`, `twitter_article_delete`. `twitter_article_get` is a public read (no session required, like `twitter_tweet_detail`); the other 7 require a customer session. The catalog is now **60 tools: 39 reads and 21 write actions**.

## 0.6.6 (2026-08-09)

### Added

- **`twitter_customer_session_delete`**, the self-serve counterpart to `twitter_customer_session`: the backend has shipped this revoke endpoint since PR #188, but no published surface carried it, so an agent could link a session with no documented way to unlink it. Takes no body field and no header beyond the API key; the handler resolves the session to delete from the auth context, which is what makes cross-key deletion impossible. Placed next to `twitter_customer_session` so the way out sits beside the way in. The catalog is now **52 tools: 37 reads and 15 write actions**.

### Fixed

- **`twitter_user_login` was missing `proxy_url` and `user_agent`**, which the backend handler reads and stores on the resulting session, governing that session's ongoing egress and fingerprint rather than just the one login call. Both were undocumented and therefore uncallable through the tool. Verified against `src/server/routes/user-login.ts`, not the spec.

## 0.6.5 (2026-08-06)

### Changed

- **`src/tools.js` is now generated at build time instead of maintained by hand.** The catalog is built from two committed inputs: `test/openapi.snapshot.json`, a vendored copy of the published OpenAPI spec, which supplies the structure (which endpoints exist, which parameters each takes, whether a parameter is required, its type); and a new hand-authored `scripts/tools.overrides.mjs`, which supplies everything the spec cannot express, namely the tool and argument descriptions a model reads to decide how to call a tool, the cross-field rules such as "provide exactly one of `username` or `user_id`", the per-call credential arguments that travel as `x-*` request headers and therefore appear in no spec, and the write / destructive / JSON-body flags. Generating the descriptions from the spec instead would have replaced tuned prose (about 307 characters per tool, with routing between sibling tools) with endpoint documentation written for a human reading the docs site (29 to 64 characters, no routing), which is a downgrade to the only text an agent actually reads. **All 51 tools are byte-identical to 0.6.3** across names, REST paths, HTTP methods, flags, argument names and ordering, required-ness, types, bounds, enum members, and every description; `test/catalog-identity.mjs` pins that against a frozen fingerprint of the 0.6.3 catalog and fails on any difference. No behaviour change for any client.
- The spec is **vendored, not fetched**. Nothing is downloaded at install time or at server boot, so the published package stays a fixed, reviewable artifact rather than one whose tool surface depends on a hostname still answering. `npm run openapi:refresh` re-vendors it as a deliberate, reviewed step and prints the route diff; `npm run build` regenerates the catalog; `npm test` regenerates it in memory and fails if the committed file was hand-edited or left stale.
- The query-string builder moved to `src/query.js` and is re-exported from `src/tools.js`, so the generated file contains catalog data and no logic. Import paths are unchanged.

### Fixed

- **`twitter_user_tweets` advertised a filter the endpoint does not apply.** Its description said it returns "a user's recent original tweets, excluding replies and retweets". Measured live against production on two accounts: `elonmusk` returned 9 retweets and 1 reply in 20 items, `sama` returned 5 retweets and 1 reply in 20. Counted on the payload's own `is_retweet` and `is_reply` booleans, not on a text heuristic, and both flags took both values in the sample so they are real fields rather than constants. This is the highest-leverage wrong text in the package: a tool description is what a model reads to decide how to call a tool, so an advertised filter that is never applied produces an agent that reasons over retweets and replies believing it has only the user's own posts. The description now states plainly that no server-side filtering happens, names the three booleans (`is_retweet`, `is_reply`, `is_quote`) to filter on, and warns that `author.username` must be read rather than assumed, because a retweet carries the original author inside `retweeted_tweet`.
- **`twitter_user_tweets_and_replies` claimed a distinction that does not exist.** It told the model "to see only original tweets, use `twitter_user_tweets`", which is the same false filter promise from the other side. On `elonmusk` both endpoints returned the same 20 tweet ids in the same order with identical reply and retweet composition. The cross-reference is replaced with an honest note that the two endpoints overlap and a pointer to the same three booleans.
- **The vendored spec was four endpoints behind the API**, missing `/users/by_ids`, `/user/blocking`, `/user/muting`, and `/media/status`, the four tools added after the snapshot was last refreshed. The parity check only noticed because it prefers the live spec over the vendored copy, so on any run without network access it reported four tools pointing at endpoints that "do not exist" and exited non-zero. Re-vendored; the offline path now passes.
- **The README was missing four of the 51 tools** (`twitter_users_by_ids`, `twitter_blocking`, `twitter_muting`, `twitter_media_status`) and still said "47 tools: 33 reads". Since the README ships inside the package and is its page on npm, those four were callable but documented nowhere. Rows added, counts corrected, and a new `test/readme-parity.mjs` compares the README against the catalog itself, so a tool can no longer ship without a row or a correct count.
- The changelog section describing the seven tools added in 0.6.2 was still headed "Unreleased" twelve days after it shipped. Retitled.

## 0.6.3 (2026-08-02)

### Added

- **Two new tools, `twitter_blocking` and `twitter_muting`**, for the accounts your authenticated account has blocked or muted. Both are cursor-paginated lists of full user objects and both read YOUR OWN lists only: there is no `user_id` argument, because X provides no way to read another account's block or mute list and an argument the API ignores would be worse than none. An empty `users` array means you block or mute nobody; it is never a silent parse failure, because the endpoint returns an error status rather than an empty page when it cannot read the list. The catalog is now **51 tools: 37 reads and 14 write actions**.
- **Registry descriptors so the server is discoverable outside npm**: `server.json` for the official MCP Registry, `smithery.yaml` with a full `configSchema` (so hosted installers prompt for the API key by name rather than showing a bare variable), and `glama.json` for the maintainer claim. npm is a pull channel; these are where agent users browse.

### Fixed

- **`npm test` was failing on `main`, which blocked any release.** `twitter_users_by_ids` and `twitter_media_status` were merged on 2026-07-31 but the catalog-count assertions were left at the pre-merge 47 tools / 33 reads, so the suite reported a mismatch that had nothing to do with the tools themselves. The counts are corrected and now carry a reads-plus-writes-equals-total invariant that does not depend on them, so two cancelling errors cannot pass.

### Changed

- Release tooling hardened. No user-facing or API behaviour change.

## 0.6.2 (2026-07-21)

### Added

- **Seven new tools, closing the gap between the MCP surface and the endpoints the API serves.** Reads: `twitter_trends` (top trends for a location, by `country` or `woeid`), `twitter_trends_locations` (every location X publishes trends for, each with its WOEID), and `twitter_account_me` / `twitter_account_payments` (your twitterapis.com account details and payment history; both free, and served on the un-prefixed `/account/*` path). Session and write: `twitter_customer_session` (register your x.com cookies against your key), `twitter_user_login` (log in with username/password, plus `totp_secret` for 2FA), and `twitter_media_upload` (upload a base64 image, returns a `media_id` for `twitter_create_tweet`). The catalog is now 47 tools: 33 reads and 14 write actions.
- **A JSON-request-body transport for the three endpoints whose handler reads one.** `twitter_customer_session`, `twitter_user_login`, and `twitter_media_upload` set `jsonBody: true`, so their arguments are sent in the JSON body rather than the query string, matching the routes that read `c.req.json()`. For these tools the credential fields are the body payload and are not diverted into `x-*` headers.
- `twitter_user_login` documents its REAL response contract, `{ ok, username, message }`. The account cookies it mints are stored server-side against your key and are never returned to the caller. (The published OpenAPI still describes an `{ auth_token, ct0, twid }` response for this endpoint, which the live handler does not send; a code comment on the tool flags the mismatch for maintainers.)

### Fixed

- **`twitter_tweet_thread` no longer advertises a `cursor` it ignores.** `/twitter/tweet/thread` returns the whole ordered thread in a single response and accepts only `id`/`url`, so the tool's `cursor` argument and its "paginate with cursor" wording were removed to match the contract (the live `openapi.json` had already dropped `cursor` here).
- **`twitter_user_about` description refreshed** to cover the fields the endpoint returns today: verification and identity-verification flags, linked website, and X's "About this account" transparency panel (account country, how the account was created, and username-change history).
- **`test/openapi.snapshot.json` regenerated from the live `openapi.json`**, bringing the vendored offline copy back in sync. It had drifted on 23 endpoints' fields, and now also carries the four new paths and the `Trend` component schemas.

### Changed

- Release tooling hardened. No user-facing or API behaviour change.

## 0.6.1 (2026-07-20)

### Fixed

- **The server advertised the wrong version.** `serverInfo.version` in the MCP handshake and the outbound `user-agent` header were both hardcoded to `0.3.0`, so every client since 0.4.0 was told it was talking to 0.3.0. Both now derive from `package.json`, so the literal cannot drift again.
- Corrected a factual error in the 0.6.0 changelog entry below: the endpoint that stopped advertising `count` alongside `twitter_tweet_replies` is `twitter_tweet_thread`, not `twitter_tweet_retweeters`. `twitter_tweet_retweeters` does accept `count` and is unchanged.

## 0.6.0 (2026-07-20)

### Fixed

- **Removed three phantom parameters from the published tool schemas.** Eleven write tools (`twitter_create_tweet`, `twitter_delete_tweet`, `twitter_favorite_tweet` / `twitter_unfavorite_tweet`, `twitter_retweet` / `twitter_unretweet`, `twitter_bookmark_tweet` / `twitter_unbookmark_tweet`, `twitter_follow_user` / `twitter_unfollow_user`, `twitter_dm_send`) advertised an optional `account` parameter that the API never accepted, so agents that passed it were silently ignored. `twitter_tweet_replies` and `twitter_tweet_thread` advertised the full pagination shape when the endpoint only accepts `cursor`.
- A fail-closed MCP-to-OpenAPI parity gate now runs on every `npm test`, so a tool schema can no longer drift from the live API contract unnoticed.
- README: corrected the Links section (the REST base URL is `https://api.twitterapis.com`; removed a link to a status page that does not exist) and added an FAQ covering signup, read-vs-write scope, supported clients, billing, and data handling.

### Breaking

- If your client explicitly passed `account` to a write tool, or `count` to `twitter_tweet_replies` / `twitter_tweet_thread`, those keys are no longer part of the schema. They were never honoured by the API, so behaviour is unchanged; only the advertised schema is now accurate.

## 0.5.0 (2026-07-06)

### Added

- `twitter_user_followers_v2` and `twitter_user_following_v2` — the v2 response shape (richer profile fields and more reliable cursoring for large follower/following audiences). Same inputs as the v1 tools (`username` / `user_id` + `cursor`). Catalog is now **40 tools** (29 reads + 11 write actions).

### No breaking changes

## 0.3.0 (2026-06-29)

### Added

- **Per-call inline credentials** for multi-account use: the 16 session tools (all writes + account-only reads) accept optional `auth_token` + `ct0` (plus optional `proxy_url` / `user_agent`) to act AS that account for a single call, with no pre-registered session, so one API key can act as many accounts. Sent as `x-auth-token` / `x-ct0` / `x-proxy-url` / `x-user-agent` request headers, never in the URL or query string.
- For write actions, set `proxy_url` to a residential proxy: X soft-blocks writes that egress from datacenter IPs.

## 0.2.0 (2026-06-25)

### Added (full API parity)

- Grew the catalog from 16 to **37 tools**: 27 reads and 10 write actions.
- New reads: `twitter_user_about`, `twitter_user_affiliates`, `twitter_check_follow_relationship`, `twitter_user_tweets_complete`, `twitter_user_likes`, `twitter_followers_you_know`, `twitter_home_timeline`, `twitter_bookmarks`, `twitter_bookmark_search`, `twitter_dm_list`, `twitter_dm_conversation`.
- New write actions: `twitter_create_tweet` (with `reply_to` / `quote`), `twitter_delete_tweet`, `twitter_favorite_tweet` / `twitter_unfavorite_tweet`, `twitter_retweet` / `twitter_unretweet`, `twitter_bookmark_tweet` / `twitter_unbookmark_tweet`, `twitter_follow_user` / `twitter_unfollow_user`.
- Tool annotations: every write is `readOnlyHint: false`; reversing actions (delete, unfollow, unlike, unretweet, unbookmark) are `destructiveHint: true` so MCP clients can prompt before a mutating call.
- Account-only reads and all writes act AS a linked X session; added an HTTP 409 error hint pointing users to link a session.

### No breaking changes

All 16 prior tool names, parameter names, and endpoint mappings are unchanged. Existing `npx @twitterapis/mcp@latest` invocations update automatically.

## 0.1.1 (2026-06-24)

### Improvements

- Tool descriptions rewritten. All 16 tool descriptions and parameter hints now use precise, concrete language matched to how MCP clients surface them. Removed hedging phrases, tightened scope statements, and added concrete value hints for paginated parameters (cursor, count limits).
- Error hints added. Each tool now carries structured error guidance covering the five most common failure codes (401, 402, 403, 404, 429) with a plain-English fix per code, so agents can self-correct without a docs lookup.
- README optimized. Quick-start, setup matrix (Claude Desktop, Cursor, Windsurf, VS Code), configuration table, full tool reference, usage examples, troubleshooting section, and pricing note all revised for clarity and scannability.
- GitHub repository established. The package now carries a canonical repository field pointing to github.com/TwitterAPIs/twitterapis-mcp (public, MIT licensed).

### No breaking changes

All 16 tool names, parameter names, and API endpoint mappings are unchanged. Existing `npx @twitterapis/mcp@latest` invocations update automatically.

## 0.1.0

First public release of the `@twitterapis/mcp` npm package. 16 read-only Twitter/X tools: search, user info, timeline, followers and following, verified followers, media, mentions, tweet detail, replies, threads, retweeters, and list members.
