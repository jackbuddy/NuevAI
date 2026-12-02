# Nueva AI: first-time experience, funnel, return triggers and retention math

Numbers marked **measured** come from the Insights first-visit pipeline for 2026-11-02 to 2026-12-02 (85 new visitors, internal/test traffic excluded).
That is a small sample from a soft launch, so read it as a baseline, not a trend. Numbers marked **target** or **assumption** are goals or guesses.

There are no accounts, no push notifications and no app-store install: Nueva AI is a web app (installable to the home screen). So "opened the app" is the
only moment we can identify someone, and the only way to reach them again is that they come back on their own or install the icon.

---

## 1. First-time user experience (first five minutes)

### Entry A: scans a QR on a poster or the TV (the main entry point)
Phone, usually walking between classes, on school Wi-Fi or cellular. The page opens at `nuevaai.org/?src=print-phone` (or `tv-lunch`, `print-glance`, ...).
The `src` tag is stored for the browser and sent with the session, so every later event knows which poster brought them.

| Time | What the user does | Screen they see |
|---|---|---|
| 0:00 | Scans the QR, taps the link | Camera banner, then the browser opens `nuevaai.org` |
| 0:02 | Waits for the page (about 1 to 2 s) | **Home / Chat, empty state**: greeting ("Good afternoon"), headline "What would you like to know?", one line "Ask in plain English, like a text to a friend who knows the school. Tap one to try it.", the message box with a rotating example, "Personalize" and "Ideas", four colored starter chips (lunch, next home game, a teacher question, winter break), the "can be wrong, check the sources" note, and the **Happening** strip (lunch card asking "Which campus?", games today, on campus, and "Your teams" once they follow one) |
| 0:05 | Reads the headline; the poster promised something specific, so they look for it | Same screen. Median time from landing to first question is **10 seconds** (measured) |
| 0:10 | Taps a starter chip or types a question ("what's for lunch", "who teaches physics") | Question appears as a blue bubble; a "Checking the lunch menu / course sheet..." line |
| 0:12 | Waits for the answer (median **2.2 s** to first answer, measured) | **Answer screen**: the answer streams in, a "from the school calendar / menu" source line, thumbs up/down, follow-up suggestions. A lunch answer with no campus saved shows a one-time "Want just your campus's menu?" nudge |
| 0:30 | Reads it. Either leaves (most visitors) or asks a second question | Same screen, a second answer below the first; the composer is now "Ask a follow-up..." with "New chat" |
| 1:00 | Rates the answer (thumbs) or opens "Sources" | Feedback chips; sources list with links to the school pages |
| 1:30 | Taps the **Calendar** tab | **Calendar**: month grid with A/B day badges, no-school days in amber, event dots, "My teams" button, filters; the selected day's events on the right (below on a phone) |
| 2:30 | Taps a day, or follows a team ("My teams" > "+ Follow a team") | Day detail with "Add to calendar" and "Ask Nueva AI"; a followed team gets a star on its game days |
| 3:30 | Taps **Resources** | Search box, six tiles (handbook, course catalog, clubs, athletics calendar, book a tour, Nexus), topic filters, curated list |
| 4:30 | Taps **Ideas** | "What can I ask?" sheet by topic (Today, Sports, Clubs, Lunch including "How many people are in the lunch line?", Calendar, Classes, Handbook) |
| After the 3rd answer or the 2nd visit | (nothing; shown when idle) | **Install prompt** for the home screen (Android / iOS instructions); never mid-task; gives up after two dismissals |
| First-run only | Personalize (optional) | Role and campus pickers; skipping is fine |

What they do **not** see: sign-up, login, a tutorial, a permission prompt. The first value arrives with no account.

### Entry B: a friend texts the link (word of mouth)
Same URL without a `src` tag (counted as "none"). Often opens inside iMessage or Instagram's in-app browser, so the install prompt may be unavailable.
Differences: the user usually arrives with a specific question already in mind (the friend said "ask it about lunch"), so the starter chips matter less and the
message box matters more. Everything after 0:02 is the same as Entry A.

### Entry C: a parent or family member, from the school's newsletter or by typing the address
Often on a laptop. They see the desktop layout of the same home screen (centered, wider). They are more likely to go to **Resources** first (handbook, tours,
calendar) than to ask a question, and to pick **Hillsborough** or **San Mateo** in the lunch card. The install prompt is rare for them.

### Entry D: a returning user opens the home-screen icon or a bookmark
Skips the first-run explainer. Lands on the same home screen, now with their saved campus, recent questions, and "Your teams" if they follow any. The lunch card
shows today's menu immediately, which is the reason most returns should happen.

---

## 2. Funnel: the milestones

```mermaid
flowchart TD
    A["Sees a poster, the TV, or a friend's text"] -->|"scans / taps"| B["1. Opened the app (session_start, src tag)"]
    B -->|"58% measured"| C["2. Interacted: tap, type, open a tab"]
    B -.->|"42% leave without doing anything"| X["Left"]
    C -->|"82% of those"| D["3. Asked a question (chat_sent)"]
    D -->|"100%"| E["4. Got an answer (chat_answered)"]
    E -->|"80%"| F["5. The answer held up (not degraded, not 'no info')"]
    F -->|"81%"| G["6. Engaged: rated it, asked again, or used Calendar / My teams"]
    G -->|"27% measured"| H["7. Returned on another day"]
    H -->|"0 of 42 measured; target 40%"| I["8. Became a regular: 3+ active days in 14"]
    G -. "parallel" .-> J["Installed to the home screen (install_accept)"]
    G -. "parallel" .-> K["Followed a team (follow_team)"]
```

The same funnel as bars, measured against target: [funnel.png](funnel.png) (source: [funnel.svg](funnel.svg)).

| # | Milestone | Event(s) | Measured (of new visitors) | What it unlocks |
|---|---|---|---|---|
| 1 | Opened the app | `session_start`, `page_view` | 100% (85) | We know which poster brought them (`src`). Nothing else: no email, no notifications |
| 2 | Interacted | any tap, type or tab change | 57.6% (49) | We know the first screen worked well enough to touch |
| 3 | Asked a question | `chat_sent` | 47.1% (40) | We have real intent and a topic |
| 4 | Got an answer | `chat_answered` | 47.1% (40) | We know the system responded (median 2.2 s) |
| 5 | The answer held up | answer not degraded, not "I couldn't find that" | 37.6% (32) | We know the content actually helped |
| 6 | Engaged | second question, thumbs, or another tab | 30.6% (26) | They have seen more than one feature |
| 7 | Returned on another day | a second active date | 8.2% (7) | Real retention |
| 8 | Became a regular | 3+ active dates in the first 14 days | **0%** (0 of 42 visitors old enough to have had 14 days) | The users that make up DAU |

Parallel milestones: installed to the home screen (the only way we can be "on their phone") and followed a team (the strongest personal hook for sports fans).

Where the big losses are (measured): **42% of first-time visitors leave without doing anything**, and only **27% of engaged users come back another day**.

---

## 3. What makes a user come back, and how long it takes

The app is a tool for small recurring questions, not a destination. People return when a school-day event gives them a reason to ask.

| Trigger | When it fires | Expected time to return |
|---|---|---|
| **Lunch**: "what's for lunch today?" and "how many people are in the lunch line?" | Every school day, in the hour before lunch. Measured usage of the whole app (all question types) peaks at **10 to 11 AM** (48 of 175 events) and is entirely on weekdays | **Next school day** for someone who found lunch useful. The strongest daily hook |
| **Games**: "when is the next home game?", the "Your teams" card, follow a team | Game days and the day before, during a season | **2 to 7 days**, whenever their team plays |
| **Calendar / schedule**: A or B day, no school, "is tomorrow a school day?" | Sunday night, Monday morning, before breaks | **About a week** |
| **Classes and clubs**: who teaches X, what clubs meet today | Course-request season, start of a semester, club fair | **Weeks**: a burst of use, then quiet. Low habit value |
| **Home-screen icon** | One tap instead of typing a URL | Turns any trigger above into a habit; the install prompt is shown after the 2nd visit or 3rd answer |
| **Word of mouth** | A friend says "ask it" | Brings new users, not returns |

What we measured so far: median time to return is **6 days** (small sample, n=10): next day 3, 2 to 3 days 1, 4 to 7 days 2, 8+ days 4. Next-day return is **2.9%**,
return within 7 days **4.4%**, average **1.22 sessions per user**, and today's average daily users is about **5.6** of 87 monthly. In other words, returns are
event-driven and weekly; nobody has a daily habit yet. The daily lunch question is the one trigger that could create one.

What we cannot do: send a reminder. There is no push, email or account. Anything that brings someone back has to be (a) something they already want daily
(lunch), (b) on a home-screen icon, or (c) a poster or friend reminding them.

---

## 4. Target retention at each step, and how many people we need for 100 daily users

"Daily user" means one browser that did anything on a given school day. The model works backward from 100 and uses only the people who become regulars,
which makes it conservative (it ignores first-time visitors, who also count on the day they arrive).

**Assumptions** (not measured, adjust as data arrives): a regular is active about **2 of every 5 school days (40%)**; **40% of people who return once become regulars**.

| Step | Target conversion from the previous step | Measured today | People needed at this step |
|---|---|---|---|
| Daily users | | about 5.6 average | **100** |
| Regulars (3+ active days in 14) | active on 40% of school days | none yet (0 of 42) | 250 |
| Returned on another day | 40% become regulars | 0% (0 of 7 returners so far) | 625 |
| Engaged (rated, asked again, or used another tab) | 45% return (measured: 27%) | 27% | 1,389 |
| The answer held up | 80% engage | 81% | 1,736 |
| Got an answer | 85% held up (measured: 80%) | 80% | 2,042 |
| Asked a question | 100% | 100% | 2,042 |
| Interacted | 85% ask (measured: 82%) | 82% | 2,402 |
| **Opened the app** | 70% interact (measured: 58%) | 58% | **about 3,430** |

**Answer: with these targets we need about 3,400 unique people to open the app to hold 100 daily users.** At today's measured return rates (8% return, same
regular and frequency assumptions) it would be about **7,600**; and since the measured regular rate is 0 so far, the real figure is unknown until a few
users form a habit.

### Reality check: the school is not 3,400 people
Whether that is reachable depends on how many people can realistically scan a poster. The same 250 regulars is a different share of a smaller audience:

| People who ever open the app | Share that must become regulars |
|---|---|
| 500 | 50% |
| 1,000 | 25% |
| 1,500 | 17% |
| 3,400 | 7.3% (the target above) |

So the lever that matters most is **how often a regular opens it**, not how many people see a poster. If regulars were active **3 of 5 school days** instead of 2,
we would need 167 regulars instead of 250. That is why the lunch question (daily, time-boxed, answered in about 2 seconds) is the product's center of gravity.

### What to change to hit the targets
1. **Interacted 58% to 70%.** 42% of new visitors do nothing. The poster promises a question ("what's for lunch"); the home screen should make that exact question one tap (the chip row does, but the Happening lunch card asks "Which campus?" before showing any value).
2. **Engaged to returned 27% to 45%.** Offer the home-screen icon after the first lunch answer (today: after 3 answers or the second visit), and make the lunch answer the first thing the icon opens to.
3. **Regulars are now measured** (Insights > First visit has a last step, "Became a regular (3+ days in 14)", plus the rate among visitors old enough to have had all 14 days). Today it is **0 of 42**: nobody has formed a habit yet, which is the number to move.
4. **Measure the top of the funnel.** There is no event for "saw a poster". The `?src=print-*` tags show scans that load the page; count posters put up and where, and compare.

*Data source:* `insights.first_time_section` (funnel), `analytics.summary` (adoption, retention, usage by hour), 2026-12-02.
