# Signup sources (Admin > Referrals > Sources)

**Why:** the owner wants to see which channels (Google, Telegram, X, ChatGPT...) bring users.

**Approved 2027-01-02.** Signups, not visits; first known source wins; only the source name is stored, never the full link.

- Browser: `frontend/src/lib/signupSource.ts` names the source once per page load, in this order: `?src=` / `utm_source` tag, referrer, ad click id, in-app browser. Kept in localStorage, sent with the signup (email body, Google/Discord `state`, Telegram widget body).
- Backend: `User.signupSource`. Mini App signups are always `telegram`. Nothing found = `direct`. Accounts from before this feature = null ("Not recorded").
- Display: a referred user whose app is unknown counts as "Friend invite". Shares are of signups with a known source. Top 10, then "See more".
- Load: no extra requests for visitors; one grouped query when an admin opens the tab.

**Approaches considered:** saving it with the signup (picked); Google Analytics (visits, not accounts); asking "How did you hear about us?" (an extra step many skip).
