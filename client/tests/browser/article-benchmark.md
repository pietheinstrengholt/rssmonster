# Article browser measurements, December 2026

These are single runs of headless Chromium on the same host. Timing includes
scripted pauses, waits for count agreement and any extra steps to reach the
end. The workloads sometimes shared the host with other tests. Use the
differences as diagnostic evidence. The [repeatable browser test](README.md#large-unread-collection-benchmark)
uses fixtures and checks behavior independently of these machine-specific times.

## Workload and correctness

- The production client used real Express Article, crawl, overview and Smart Folder routes, isolated SQLite databases, controlled account settings and six synthetic RSS feeds. Three crawl passes in each layout yielded 480, 12 and zero new Articles, with 246 Hot Articles at the end. Separate database copies restored the same starting IDs for comparisons. The 1,008-Article runs extended the test data with 516 distinct fixture rows.
- The active tab used Expanded or Reader at 1366 × 850, or mobile portrait at 390 × 844. Two desktop tabs exposed both Categories and their feeds. The mobile menus were sampled at milestones. The browser advanced every 65 ms for the main runs, 45 ms for Reader list scrolling and 48 ms for the long runs. The harness added 350 ms to read writes near the end. This simulates pending writes on a local API.
- Read and Category each traversed 246 Articles. Unread and mixed each traversed 492. Mixed selected the Everything Smart Folder. The two Reader list-only runs kept all 492 unread. Selecting each Article and leaving the last one completed the Reader runs. Scrolling past the last card completed Expanded and portrait without resizing or clicking the bulk action. The prior Expanded run left two visible and portrait left one or two.
- The main comparison, long runs and historical repeats below gave 520 checkpoints with no unresolved differences or out-of-scope writes. Read retained the original 246 unread IDs. Category left 246 outside the selection. Hot retained all 492 unread. The Heat Smart Folder left only the 246 non-Hot Articles unread. Hot membership and unread Hot membership were checked separately. Smart Folder result limits were unchanged.
- The reload test revisited the server after 100, 220 and 400 Articles. The first 20 IDs on each reload matched the current unread order. No cursor pages were skipped and the final reload showed zero unread.
- The real API runs blocked service workers for repeatability. A separate service-worker-controlled browser test covered offline cold startup, reload and replay. The tests used simulated viewports and local data. Physical devices and production networks remain unmeasured.

## Immediately before and after the changes

Each pair shows the existing workspace followed by the updated workspace.
The Counts column includes both overview and Smart Folder count requests across tabs.
Wait measures time from a scripted pause to sampled UI and database agreement,
including polling and outstanding writes. The wait can include multiple requests.
FPS samples movement. Long tasks exceed 50 ms. Peak elements are attached
document elements sampled at checkpoints. Detached nodes were not measured.

| Workload | Seconds | FPS | Long tasks | Peak elements | Wait p95 ms | Requests | Counts | Recommendations |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Expanded read | 19.4 → 19.2 | 59.2 → 59.6 | 3 → 2 | 21384 → 9330 | 26 → 22 | 305 → 305 | 8 → 8 | 0 → 0 |
| Expanded category | 39.4 → 35.1 | 58.9 → 59.3 | 9 → 0 | 21457 → 9403 | 1489 → 1667 | 438 → 437 | 92 → 92 | 0 → 0 |
| Expanded unread | 72.1 → 66.9 | 58.6 → 58.8 | 19 → 12 | 42086 → 17978 | 1903 → 1500 | 849 → 826 | 174 → 166 | 0 → 0 |
| Expanded mixed | 74.3 → 71.3 | 57.9 → 58.3 | 30 → 20 | 42086 → 17978 | 1512 → 1678 | 893 → 879 | 175 → 171 | 0 → 0 |
| Portrait read | 20.4 → 19.8 | 59.0 → 59.7 | 8 → 0 | 21165 → 9111 | 9 → 9 | 309 → 309 | 9 → 9 | 0 → 0 |
| Portrait category | 35.1 → 35.8 | 58.8 → 59.5 | 7 → 1 | 21207 → 9153 | 1480 → 1478 | 433 → 442 | 87 → 93 | 0 → 0 |
| Portrait unread | 73.2 → 67.4 | 58.8 → 58.9 | 20 → 8 | 41871 → 17763 | 1653 → 1667 | 874 → 818 | 181 → 165 | 0 → 0 |
| Portrait mixed | 73.6 → 71.7 | 58.7 → 58.5 | 22 → 20 | 41871 → 17763 | 1461 → 1867 | 870 → 908 | 179 → 177 | 0 → 0 |
| Reader Read | 36.6 → 24.9 | 30.7 → 58.6 | 50 → 0 | 3181 → 3132 | 15 → 32 | 428 → 309 | 8 → 8 | 252 → 8 |
| Reader Category | 81.3 → 43.3 | 37.5 → 58.6 | 224 → 0 | 3252 → 3203 | 4716 → 1869 | 925 → 537 | 131 → 99 | 253 → 21 |
| Reader list only Unread | 27.1 → 25.5 | 57.5 → 59.9 | 23 → 0 | 5554 → 5505 | – → – | 69 → 69 | 8 → 8 | 6 → 6 |
| Reader list only mixed | 27.0 → 25.7 | 57.7 → 59.9 | 21 → 0 | 5554 → 5505 | – → – | 72 → 72 | 8 → 8 | 7 → 7 |
| Reader selection Unread | 166.3 → 89.9 | 33.1 → 54.5 | 653 → 5 | 5554 → 5505 | 5163 → 2256 | 1802 → 1131 | 221 → 186 | 497 → 31 |
| Reader selection mixed | 167.6 → 73.5 | 32.7 → 58.4 | 656 → 0 | 5554 → 5505 | 5210 → 1478 | 1821 → 951 | 232 → 175 | 498 → 32 |

The 14 runs used 10,088 → 7,993 API requests, including 1,513 → 1,365 count
requests, 995 → 673 sync requests and 1,513 → 105 recommendation requests.
In an independent 24-selection test, the median time to the second animation
frame at 20, 240 and 492 rows changed from 32.8, 44.8 and 66.2 ms to 30.4,
29.9 and 28.8 ms. At 492 rows p95 fell from 123.1 to 31.4 ms. That probe
measured the navigation burst. The fixture test also waited for the final
recommendation response.

## Longer lists

Each triple shows the earlier run before automatic batching changes, the
previous implementation and this version. Median and p95 measure convergence
every 50 Articles. Heap is the peak sampled JavaScript heap used.

| Workload | Seconds | FPS | Long tasks | Heap MiB | Elements | Median ms | p95 ms | Counts | Sync |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Expanded | 112.9 → 122.7 → 83.4 | 57.4 → 56.5 → 58.8 | 29 → 40 → 7 | 184 → 186 → 134 | 85430 → 85430 → 36038 | 1900 → 1749 → 1110 | 4430 → 5227 → 1865 | 221 → 218 → 172 | 430 → 331 → 268 |
| Portrait | 96.7 → 110.2 → 100.4 | 58.0 → 57.3 → 57.8 | 18 → 32 → 37 | 185 → 176 → 134 | 85436 → 85436 → 35827 | 1127 → 1710 → 1870 | 3052 → 3925 → 2246 | 217 → 206 → 175 | 361 → 287 → 328 |

The page still keeps Article cards mounted. Mounting the menu actions only
while a menu is open reduced attached elements by about 58%. The first
portrait repeat had higher median wait and more long tasks and sync requests
than the prior run, even as the slowest waits improved. A separate portrait
repeat without other benchmark jobs finished in 80.2 seconds at 58.7 FPS,
with 6 long tasks, a 138 MiB peak heap and the same 35,827 elements. Median
and p95 were 935 and 1,679 ms. The run issued 1,694 requests, including 194
count requests and 271 sync batches. It reached zero by scrolling and stayed
there after reload. These measurements vary with concurrent host load.

## Previous eight desktop scenarios

The same three stages are shown here. The reload scenario restarts frame
sampling with each document, so its FPS covers only the final segment.

| Workload | Seconds | FPS | Requests | Counts | Sync |
| --- | ---: | ---: | ---: | ---: | ---: |
| Read | 19.2 → 19.4 → 20.2 | 59.4 → 59.2 → 57.3 | 549 → 305 → 305 | 8 → 8 → 8 | 0 → 0 → 0 |
| Read repeat | 19.5 → 19.3 → 20.3 | 59.1 → 59.7 → 57.2 | 549 → 305 → 305 | 8 → 8 → 8 | 0 → 0 → 0 |
| Hot | 19.5 → 19.6 → 20.0 | 59.3 → 59.1 → 57.6 | 549 → 305 → 305 | 8 → 8 → 8 | 0 → 0 → 0 |
| Category | 36.1 → 39.0 → 37.6 | 59.3 → 58.9 → 57.5 | 515 → 440 → 530 | 110 → 92 → 100 | 60 → 20 → 81 |
| Heat Smart Folder | 34.8 → 39.9 → 34.8 | 59.5 → 58.7 → 59.2 | 510 → 456 → 444 | 114 → 100 → 92 | 57 → 24 → 21 |
| Everything Smart Folder | 67.0 → 69.4 → 69.5 | 59.1 → 58.9 → 58.1 | 992 → 830 → 885 | 193 → 169 → 166 | 148 → 42 → 86 |
| Unread | 63.5 → 70.4 → 69.5 | 59.1 → 59.0 → 57.9 | 957 → 837 → 889 | 190 → 175 → 172 | 131 → 44 → 78 |
| Unread with reloads | 69.0 → 76.2 → 78.1 | 62.5 → 62.5 → 62.5 | 1006 → 847 → 968 | 213 → 173 → 178 | 141 → 44 → 125 |

The eight repeats ran alongside other workloads. Requests rose from 4,325
to 4,631, largely from additional sync batches (174 → 391). Count traffic
was nearly unchanged at 733 → 732. Each peer still needs counts for its own
selection. The lease check eliminates a specific redundant refresh after a
peer drains the queue. It does not eliminate per-tab refreshes.

## Earlier smaller collections

The archived Phase 6 comparison covered 252 Articles. Desktop requests
fell from 1,495 to 538 and portrait requests from 2,225 to 599. The
corresponding tail frame rates improved from 43.8 and 41.4 FPS to 59.6
FPS in both layouts. The separate 240-Article and 252-Article desktop
settling checks fell from 3,876 to 60 ms and 7,803 to 454 ms respectively.
The earlier desktop runs still left two visible Articles and portrait left
one. The current larger Expanded and portrait runs reached zero using the
normal viewport and wheel. Collection sizes, polling and timing windows differ,
so the smaller runs are historical context only.

## Controlled mixed Smart Folder repeat

Running the 492-Article Everything Smart Folder alone gave the following
results. All three used the same six feeds, three tabs and delayed writes.

| Measure | Before batching | Previous | Current |
| --- | ---: | ---: | ---: |
| Elapsed seconds | 62.2 | 67.2 | 62.7 |
| Moving FPS | 59.3 | 59.3 | 59.6 |
| Long tasks | 15 | 13 | 6 |
| Peak heap MiB | 105 | 107 | 80 |
| Median wait ms | 737 | 1,105 | 918 |
| p95 wait ms | 1,472 | 1,476 | 1,464 |
| API requests | 959 | 822 | 812 |
| Count requests | 199 | 167 | 165 |
| Sync requests | 120 | 39 | 32 |
| Unread after normal bottom scroll | 2 | 2 | 0 |

The isolated portrait and mixed repeats added 52 passing checkpoints for
572 total. Some work remains proportional to the number of loaded Articles.
In particular, these results do not establish a fixed memory ceiling.

## Continuous scrolling and cross-tab counts

The follow-up compares the two most recent runs of the same 21 scenarios.
The first run already included the rendering and final-scroll changes above.
Both used the production build, real local API, isolated databases and two
additional desktop tabs. Timing includes polling and scripted waits. Some
scenarios shared the host with other browser jobs. These are single samples.

The 14 regular runs paused for checks. Three more runs reloaded after 100,
220 and 400 Articles. Three continuous runs advanced every 46 ms plus browser
overhead, sampling every 20 Articles and at the end without waiting for counts.
These added 350 ms to writes for the last 60 Articles. The fourth continuous
run used Expanded with no added delay. Reader list scrolling alone preserves
unread state. The active Reader runs select Articles and leave the last one.
The Reader timings below separate list-only scrolling from selection.

Peak gap is the largest sampled absolute difference between the active tab
and either other tab for Unread. Recovery measures the wait for zero unread
and agreement after the final scroll or Reader selection change. It includes
pending writes and polling. The samples do not establish an upper bound.

| Continuous run | Peak gap in Articles | Recovery ms |
| --- | ---: | ---: |
| Expanded | 344 → 59 | 7,498 → 2,322 |
| Portrait | 233 → 40 | 5,208 → 1,500 |
| Reader | 388 → 39 | 8,001 → 2,601 |
| Expanded without delay | 263 → 58 | 1,622 → 1,092 |

At Article 400 in Expanded, the previous active tab showed 148 unread,
the database had 152 and the other tabs showed 409 and 492. The updated
run showed 99, 102, 102 and 102 respectively. The overlapping Heat Smart
Folder went from showing its original 246 on the active tab to showing 51
at the same position in the new run. Hot membership stayed at 246.

All 411 checkpoints agreed after settling. The first sample at all 264
pauses with read activity still showed at least one difference. Across those
pauses the median wait rose from 1,110 to 1,133 ms and p95 from 1,659 to
1,680 ms. All nine mid-run reloads returned the expected first 20 IDs.
Read and passive Reader list runs issued no read writes. There were no
unexpected status changes or skipped pages.

Across the 21 scenarios, sync batches fell from 1,146 to 689 and count
requests rose from 1,984 to 2,495. Total requests rose from 13,296 to
13,660. The three delayed continuous runs together fell from 111.5 to
101.2 seconds. Regular runs were generally slower. In particular Reader
Read fell from 59.5 to 55.7 moving FPS. These runs cannot separate the
effects of concurrent host load from the effects of the changes.

The table shows previous → latest, with a single value when unchanged.

| Workload | Seconds | Moving FPS | API requests | Count requests | Sync batches |
| --- | ---: | ---: | ---: | ---: | ---: |
| Expanded Read | 19.4 → 20.1 | 59.5 → 58.2 | 305 → 304 | 8 | 0 |
| Expanded Category | 34.3 → 37.6 | 59.6 → 58.1 | 441 → 495 | 92 → 113 | 19 → 31 |
| Expanded Unread | 67.4 → 69.8 | 59.1 → 58.9 | 808 → 838 | 165 → 179 | 32 → 36 |
| Expanded mixed | 66.9 → 68.2 | 59.0 → 58.9 | 815 → 836 | 165 → 176 | 34 → 36 |
| Expanded reloads | 75.0 → 77.3 | 59.1 → 58.7 | 856 → 871 | 174 → 182 | 43 → 37 |
| Expanded continuous | 35.3 → 31.5 | 58.5 → 57.8 | 782 → 772 | 24 → 114 | 166 → 60 |
| Expanded continuous without delay | 27.5 → 27.4 | 59.3 → 59.4 | 787 → 802 | 42 → 113 | 152 → 63 |
| Portrait Read | 20.0 → 20.9 | 59.7 → 58.4 | 309 | 9 | 0 |
| Portrait Category | 35.4 → 38.0 | 59.5 → 59.4 | 441 → 460 | 93 → 102 | 18 → 19 |
| Portrait Unread | 67.9 → 69.2 | 59.1 | 821 → 842 | 167 → 172 | 37 → 36 |
| Portrait mixed | 67.7 → 68.6 | 59.2 → 59.0 | 820 → 850 | 166 → 178 | 35 → 37 |
| Portrait reloads | 75.6 → 79.2 | 58.7 → 59.1 | 899 → 874 | 181 | 65 → 34 |
| Portrait continuous | 33.0 → 30.3 | 58.0 → 57.8 | 744 → 753 | 37 → 110 | 112 → 35 |
| Reader Read | 23.3 → 27.9 | 59.5 → 55.7 | 309 → 311 | 8 | 0 |
| Reader Category | 40.7 → 41.6 | 59.4 → 58.9 | 466 → 502 | 92 → 99 | 22 → 26 |
| Reader Unread list only | 25.5 → 25.9 | 60.0 → 59.8 | 69 | 8 | 0 |
| Reader mixed list only | 25.6 → 25.7 | 60.0 | 72 | 8 | 0 |
| Reader reloads | 76.4 → 78.1 | 59.9 → 59.7 | 885 → 927 | 174 → 187 | 48 → 45 |
| Reader continuous | 43.3 → 39.4 | 58.1 → 57.6 | 806 → 829 | 24 → 134 | 167 → 59 |
| Reader Unread | 72.9 → 74.5 | 58.8 → 57.2 | 904 → 950 | 170 → 196 | 82 → 62 |
| Reader mixed | 80.0 → 80.4 | 57.2 → 55.6 | 957 → 994 | 177 → 218 | 114 → 73 |

### Follow-up with 1,008 Articles

The new long runs ran sequentially. The baseline uses the last Expanded run
and the isolated portrait repeat above. Both new runs returned all 1,008 IDs
in order and reached zero after a final scroll. They stayed at zero after
reload. All 48 checkpoints agreed. The portrait run checked desktop sidebars
in the two other tabs. The 492-Article scenarios also checked mobile menus.

| Measure | Expanded | Portrait |
| --- | ---: | ---: |
| Seconds | 83.4 → 80.1 | 80.2 → 78.7 |
| Moving FPS | 58.8 → 59.0 | 58.7 → 58.8 |
| Median wait ms | 1,110 → 942 | 935 → 939 |
| p95 wait ms | 1,865 → 1,533 | 1,679 → 1,321 |
| API requests | 1,671 → 1,601 | 1,694 → 1,615 |
| Count requests | 172 → 244 | 194 → 249 |
| Sync batches | 268 → 93 | 271 → 97 |
| Peak heap MiB | 134 → 138 | 138 → 135 |
| Peak attached elements | 36,038 → 36,038 | 35,827 → 35,827 |

The latest build completed both runs faster without
reducing the number of mounted cards. The results still show growth with
list length. The 1,008-Article runs loaded 50 cursor pages each.

The isolated 492-Article mixed repeat finished in 63.4 seconds versus
62.7 previously, both at 59.6 FPS. Median and p95 waits moved from
918 and 1,464 ms to 1,093 and 1,484 ms. Peak heap fell from 80 to 70 MiB.
API requests rose from 812 to 815, count requests from 165 to 170, and
sync batches fell from 32 to 28. All 28 checkpoints passed, for 487 across
the latest matrix, long lists and isolated mixed repeat.

## Network workstream acceptance run

Compared the archived run of the workspace committed as `13f50389` with
the batched observation and shared count implementation. The 21 scenarios
used the same Chromium harness, production builds, real Express Article,
Feed, overview and Smart Folder routes, six controlled RSS sources and
isolated SQLite databases. Settings and auth bootstrap were controlled.
Each of the three fresh crawl sequences yielded 480, 12 and zero new Articles.
The totals below exclude crawl setup and the separate long runs. Traffic
measures HTTP request counts across three tabs. Times include scripted
delays and polls. Other validation jobs shared the host during some runs.

| Measure | Before | After | Acceptance |
| --- | ---: | ---: | ---: |
| API requests | 13,422 | 5,164 | ≤9,400 |
| Overview and Smart Folder count requests | 2,417 | 1,627 | ≤1,850 |
| Observation-only requests | 8,073 | 475 | ≥75% reduction |
| Settling wait p95 | 1,652 ms | 1,832 ms | ≤2,000 ms |
| Slowest continuous recovery | 2,287 ms | 1,984 ms | ≤3,000 ms |
| Moving FPS across active runs | 58.8 | 58.5 | ≥55 |
| Peak sampled JS heap | 84 MiB | 89 MiB | No material regression |
| Sum of timed traversals | 1,008.3 s | 1,042.0 s | ≤10% increase |

Of the 8,100 single-Article seen calls before batching, 27 also assigned
read state. Those 27 remained separate in the new run. All 8,164 submitted
batch rows referenced Articles with persisted firstSeen values. Repeated
observations are allowed. The benchmark checks the IDs in successful
requests, while the interaction tests cover duration and attention upgrades.

All 411 checkpoints agreed after settling. Read and passive Reader runs
preserved the unread IDs. Category runs cleared only their three feeds.
The nine reloads after 100, 220 and 400 Articles returned the expected first
20 IDs. The largest sampled Unread gap between tabs was 59 Articles, previously
57. The synchronization batch count rose from 625 to 664 and recorded long
tasks from 91 to 131. The median wait rose from 1,112 to 1,291 ms. The
request savings came with a modest increase in ordinary settling time.

Each pair below shows before → after. A single number indicates no change.

| Workload | Seconds | Moving FPS | API requests | Count requests | Sync batches |
| --- | ---: | ---: | ---: | ---: | ---: |
| Expanded Read | 19.3 | 59.4 → 59.5 | 304 → 68 | 8 | 0 |
| Expanded Category | 34.5 → 36.8 | 59.4 | 439 → 174 | 92 → 70 | 17 |
| Expanded Unread | 67.1 → 70.4 | 59.3 → 58.7 | 829 → 278 | 178 → 116 | 32 → 30 |
| Expanded mixed | 67.4 → 70.1 | 59.1 → 58.8 | 830 → 287 | 174 → 121 | 34 → 33 |
| Expanded reloads | 75.4 → 79.1 | 58.9 → 58.7 | 860 → 349 | 178 → 132 | 32 → 40 |
| Expanded continuous | 31.0 → 30.1 | 57.9 → 57.5 | 774 → 241 | 114 → 55 | 43 → 41 |
| Expanded continuous without delay | 27.0 → 26.9 | 59.3 → 59.6 | 789 → 251 | 111 → 48 | 59 → 52 |
| Portrait Read | 20.1 | 59.5 → 59.2 | 309 → 72 | 9 | 0 |
| Portrait Category | 35.3 → 38.4 | 59.5 → 59.3 | 443 → 177 | 95 → 69 | 17 |
| Portrait Unread | 69.9 → 74.8 | 59.1 → 58.4 | 824 → 307 | 176 → 129 | 31 → 30 |
| Portrait mixed | 67.7 → 70.9 | 59.1 → 58.8 | 838 → 293 | 170 → 120 | 35 → 29 |
| Portrait reloads | 76.7 → 80.8 | 59.3 → 58.7 | 845 → 350 | 172 → 134 | 31 → 37 |
| Portrait continuous | 29.8 → 29.0 | 58.4 → 57.7 | 769 → 266 | 110 → 55 | 41 → 62 |
| Reader Read | 23.8 → 23.3 | 59.2 | 309 → 76 | 8 | 0 |
| Reader Category | 40.4 → 42.8 | 59.6 → 59.3 | 469 → 245 | 97 → 68 | 18 → 30 |
| Reader Unread list only | 25.7 → 25.8 | 60.0 → 59.9 | 69 → 71 | 8 | 0 |
| Reader mixed list only | 25.8 → 25.7 | 59.9 | 72 → 74 | 8 | 0 |
| Reader reloads | 78.7 → 81.2 | 59.9 → 59.8 | 897 → 418 | 177 → 138 | 40 → 48 |
| Reader continuous | 37.8 → 37.3 | 58.0 → 57.9 | 837 → 316 | 134 → 74 | 70 → 80 |
| Reader Unread | 75.8 → 78.3 | 57.9 → 58.1 | 949 → 420 | 194 → 126 | 61 → 59 |
| Reader mixed | 79.1 → 80.9 | 56.7 → 55.5 | 967 → 431 | 204 → 131 | 64 → 59 |

### Long lists after network changes

The same 1,008-Article fixtures produced 24 passing checkpoints per layout.
All IDs were traversed in order with first exposure persisted, no out-of-scope
writes, and zero remaining after the last scroll and reload. These 48 checks
bring the total to 459. The desktop and mobile runs each used 46 observation
requests. The comparisons use the isolated long runs above.

| Metric | Expanded | Portrait |
| --- | ---: | ---: |
| API requests | 1,601 → 551 | 1,615 → 534 |
| Count requests | 244 → 160 | 249 → 152 |
| Seconds | 80.1 → 78.0 | 78.7 → 79.5 |
| Moving FPS | 59.0 → 59.0 | 58.8 → 58.5 |
| Wait p95 ms | 1,533 → 1,481 | 1,321 → 1,320 |
| Peak JS heap MiB | 138 → 129 | 135 → 131 |
| Peak attached elements | 36,038 | 35,827 |

The agreed traffic and responsiveness thresholds passed. Further reductions
in cross-tab traffic and rendering changes are outside this workstream.
