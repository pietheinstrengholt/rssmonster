# Article browser measurements, December 2026

See the [2.4 MySQL baseline](2.4-baseline.md) for the final pre-3.0 measurements.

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

## Rendering long collections

The baseline is `166e7129`, after observation batching and count request
sharing. The rendering change keeps the cursor pages and Article objects in
memory and bounds mounted components. It does not impose a new collection
limit, evict offline records or change a Smart Folder limit.

`useArticleWindow` measures keyed rows in their existing scroll surface. Up to
24 rows stay mounted for small collections. Larger collections render the
viewport with two extra rows on each side (one in the inset desktop Headlines
pane), retaining focused controls, open
Headlines, playing media and keyboard targets as needed. The layout preserves
normal flow, including the Reader item margin and stream divider spacing.
Check those measurements when changing card CSS. The sticky date and stream
visibility observers follow mounted rows. Reader keeps a separate selected
detail panel. A stale intersection or a row first mounted above the viewport
cannot mark an Article read.

The cursor sentinel stays after the trailing space. Fast navigation can move
the sentinel out of the 800 px prefetch zone and back between browser frames.
After an append, a measured exit from the current root allows the next entry.
The existing request lock, error handling and manual Load more action remain
in force.

### Controlled Chromium stress check

See the [scale commands](README.md#long-collection-rendering). Both builds
used the same generated content and page size. The baseline could address a
permanently mounted row directly. The new probe jumps to the end of each
loaded page, then returns by scroll offset because most rows are unmounted.
Compare the magnitude of the changes. Timings depend on the machine, other
active tabs and the navigation method. Task time covers forward traversal,
including collection updates, and excludes the backward jumps.

| Desktop, 5,000 Articles | Expanded before | Expanded after | Headlines after | Reader after |
| --- | ---: | ---: | ---: | ---: |
| Sampled document elements | 165,707 | 1,354 | 1,207 | 939 |
| Heap after GC, MiB | 481 | 24 | 23 | 23 |
| Cumulative task time, ms | 98,561 | 9,397 | 5,126 | 8,941 |
| Backward p95, ms | 98 | 31 | 42 | 23 |
| Late content drift, px | — | 0 | 0 | 0.03 |

The 5,000-Article baseline was measured in Expanded only. The targets were
at most 4,000 elements, 180 MiB after GC, 40 ms backward p95,
8 px drift and at least 40% less cumulative task time in Expanded. The
backward check is sensitive to competing CPU load. Measure one layout at a
time. The controlled probe checks rendering and pagination. The separate
real API runs check read state and counts.

The 1,000-Article checks covered every stored mode on desktop and a 390 px
portrait viewport. Reader falls back to the stream on that viewport.
The table compares document elements at the end of the original run with
the maximum sampled after windowing. Post-GC heap was 9–10 MiB. Additional
200-Article checks covered widths 767, 768, 820, 879, 880, 1023 and 1024 px.

| Mode | Desktop before → after | Portrait before → after |
| --- | ---: | ---: |
| Expanded | 33,707 → 1,354 | 33,540 → 1,187 |
| Headlines | 32,692 → 1,175 | 29,525 → 933 |
| Reader | 9,772 → 868 | 33,529 → 1,176 |
| Summarized | 32,707 → 1,334 | 32,540 → 1,167 |
| Summary bullets | 35,692 → 1,394 | 35,525 → 1,227 |

The client pins `@tanstack/vue-virtual` at 3.13.12. Version 3.14.4 exceeded
the precache budget in the prototype. The generated icon sprite now omits
redundant symbol classes. Icon IDs, paths and classes on rendered icons are
unchanged. The precache grew from 1,372.09 to 1,383.46 KiB, within the
existing 1,420,000-byte limit. Check both bundle and precache sizes on upgrade.

### Real API comparison

The same 21 scenarios as the previous network benchmark ran against isolated
SQLite databases with the real Express Article, Feed, overview and Smart Folder
routes. Settings, authentication and RSS sources were controlled. Three fresh
crawl sequences each returned 480, 12 and zero new Articles. The navigation
harness now addresses logical indexes and returns to the start before
replaying the Reader list. It compares all traversed IDs with the database,
including after reloads at 100, 220 and 400 Articles. The numbers below include
scripted waits and 350 ms delayed writes. Crawl setup and the 1,008-Article
runs are separate. Browser suites and client coverage shared the host for
portions of the run.

| Measure | Before | After |
| --- | ---: | ---: |
| Settled count checkpoints | 411 | 411 |
| API requests | 5,164 | 5,223 |
| Overview and Smart Folder count requests | 1,627 | 1,696 |
| Observation batch requests | 475 | 472 |
| Sum of timed traversals, seconds | 1,042.0 | 1,052.3 |
| Moving FPS across active runs | 58.5 | 58.6 |
| Count settling p95, ms | 1,832 | 1,897 |
| Slowest continuous recovery, ms | 1,984 | 1,872 |
| Peak sampled JS heap, MiB | 89 | 39 |

Traffic increased 1.1% and traversal time increased 1.0%, within the 10%
allowance. All 8,147 submitted observation rows referenced Articles with
persisted first exposure. Read and Reader list-only runs made no state
writes. There were no missing or out-of-scope IDs, incorrect settled counts
or HTTP failures. During continuous scrolling, peer tabs briefly trailed by
up to 59 Articles. The final visible Article still waits for a pass above
the viewport or an explicit action. Reader still marks on selection change.

| 1,008 Articles, three tabs | Expanded before → after | Portrait before → after |
| --- | ---: | ---: |
| Peak document elements | 36,038 → 1,444 | 35,827 → 1,233 |
| Peak sampled JS heap, MiB | 129 → 40 | 131 → 33 |
| API requests | 551 → 505 | 534 → 517 |
| Timed traversal, seconds | 78.0 → 87.8 | 79.5 → 80.1 |
| Moving FPS | 59.0 → 58.8 | 58.5 → 59.9 |
| Wait p95, ms | 1,481 → 2,212 | 1,320 → 1,686 |

Both long runs loaded 50 cursor pages in addition to the first, traversed
all 1,008 IDs in order, recorded first exposure for all of them and reached
zero unread after scrolling and reloading. All 48 checkpoints passed.

Two timings warranted isolated repeats. Expanded took 75.9 seconds for
1,008 Articles at 60.0 FPS with 41 MiB peak heap, 532 requests and a
1,316 ms settling p95. Reader continuous scrolling went from 50.8 FPS in
the shared run to 59.7 FPS in isolation (32.2 seconds). The tables retain
the original multi-scenario results. The targets were 55 moving FPS and
at most 90 MiB peak sampled JS heap at 1,000 Articles.

The 21-scenario run started before the final rendering adjustments. A collapsing row
now retains the mounted range until the corrected scroll offset arrives.
Mobile and tablet Headlines checks reproduced a temporary row replacement
before the change and kept the anchor mounted afterwards. In the desktop
Headlines pane, reducing the buffer from two rows to one brought backward
p95 from 44, 42 and 40 ms to 35, 40 and 34 ms in repeated runs. A smaller
buffer in the mobile shell removed the preceding row too early, so shell
scrolling keeps two rows. The table uses the first measurements after the final read-state change.
Desktop Headlines measured 42, 45 and 39 ms in the final series, missing
the 40 ms target in two runs. Keep this as an open performance finding.
The other stress limits passed.
The scale probes, isolated API repeats and client CI cover the collapse
adjustment. The smaller buffer applies only to desktop Headlines, outside
the three real API layouts. It was checked separately in Chromium.

Forward scrolling also checks the last live position of previously visible
rows leaving the render window. This catches a pass above the viewport
before Vue removes the row and its observer. Only the same Article at the
same logical position qualifies. In a separate 247-Article Headlines pass
at 50 ms per row, desktop retained the last 13 unread and mobile retained
the last 14. Both sets were contiguous with no earlier unread IDs. The
additional geometry check runs only in the forward direction.

The final real API checks repeated 492-Article rapid scrolling on desktop
and mobile. They ran at 59.8 and 60.0 FPS respectively, with all IDs in
order, all exposures recorded, zero remaining unread and six additional
settled count checks. These repeats are excluded from the comparison totals.

## ArticleFeed architecture review, Phase 4

Compared local commit `0b9ef9ac` with the collection, observation and
reconciliation changes. Both production builds ran sequentially through
the same Chromium rendering probes. No layout or virtualization settings
changed. The table shows one run per desktop layout at 5,000 Articles.

| Measure | Expanded before → after | Headlines before → after | Reader before → after |
| --- | ---: | ---: | ---: |
| Peak document elements | 1,355 → 1,355 | 1,176 → 1,208 | 869 → 869 |
| Heap after GC, MiB | 24 → 24 | 23 → 23 | 23 → 23 |
| Cumulative task time, ms | 9,779 → 9,492 | 5,448 → 5,266 | 8,685 → 9,030 |
| Backward p95, ms | 33 → 31 | 35 → 41 | 25 → 24 |

All ten 1,000-Article checks across the five desktop and portrait modes
and all seven 200-Article Reader breakpoint checks reached the last ID.
At 1,000 Articles both builds peaked at 1,395 elements and 11 MiB after
GC. Desktop Summary Bullets also measured 41 ms on backward navigation
in the new build. Maximum drift across all probes was 0.032 px or less.
The 247-Article continuous Expanded check recovered in 1,353 → 1,253 ms
with 13 observation batches and 27 synchronization requests in each run.
The last visible Article remained unread until it was passed.

### Real API and synchronization

The 21-scenario matrix used production Chromium builds and isolated SQLite
copies of the same 492-Article fixture. Express served Article, Feed,
overview, Smart Folder and session validation requests. Settings and RSS
sources were controlled. A separate three-crawl sequence on each build
added 480, 12 and zero Articles. The matrix exercised desktop Expanded,
desktop Reader and mobile portrait. It included 246-Article Read and
category runs, passive Reader scrolling, rapid selection, reloads at
100, 220 and 400 Articles, two peer tabs and 350 ms delayed writes.
These measurements include scripted waits. They exclude setup, crawls,
the separate service worker checks and the long runs.

The primary comparison used five workers per build. Active FPS and
settling p95 exclude Read and passive Reader list runs. A checkpoint
compares the database with visible total, Category, Feed, Hot and Smart
Folder counts, including the capped results. Mobile menus are sampled
separately after the main count poll.

| Measure | Phase 3 | Phase 4 |
| --- | ---: | ---: |
| Matching checkpoints including mobile menus | 410/411 | 411/411 |
| API requests | 5,274 | 5,168 |
| Overview and Smart Folder count requests | 1,694 | 1,635 |
| Observation batch requests | 476 | 462 |
| Sum of timed traversals, seconds | 1,148.7 | 1,127.9 |
| Active moving FPS | 58.4 | 59.6 |
| Peak sampled JS heap, MiB | 37 | 38 |
| Count settling p95, ms | 4,248 | 4,228 |
| Continuous recovery, Expanded / portrait / Reader, ms | 4,521 / 4,814 / 2,015 | 4,905 / 5,154 / 1,623 |

Traversal order, read scope and reload prefixes passed on both builds.
Read and list-only Reader runs made no state writes. All 8,165 observation
rows on the new build referenced Articles with persisted first exposure.
No browser HTTP failures occurred. Traffic and traversal time fell 2.0%
and 1.8% respectively. These small differences are within run variability.

Both builds exceeded the 2,000 ms settling and 3,000 ms worst recovery
targets. Session validation overlapped optional inference capability
timeouts. There were 178 → 167 validation requests over two seconds.
A lighter paired Expanded repeat with assistant discovery disabled
recorded no such requests and recovered in 2,024 → 1,608 ms at
59.8 → 59.9 FPS. Both concurrency and discovery changed in that repeat,
so it does not isolate a single cause. No server settings changed in
the repository.

Nine separate throttled full-app checks passed, including switching
Smart Folders during pending reads, delayed original opens, cross-tab
counts, view preferences and recovery. The offline browser suite covered
IndexedDB, two-tab coordination and service-worker-controlled cold startup.

An extra run with overlapping browser suites passed all 411 checkpoints
but missed several performance targets. It took 1,236.5 seconds of summed
traversal time, averaged 53.9 active FPS and sent 5,814 requests, including
1,899 count requests. Concurrent browser workload matters when comparing
results. In a separate pair of concurrent Reader stress tests with assistant
discovery off, both versions dropped to about 41 FPS and took over four
seconds to settle.

The mobile refresh probe opens each menu separately. On the baseline,
the Everything, Heat and Limited badges briefly showed 1 after the
database and peer tabs reached zero. Sampling again before reloading
confirmed the same ordering on both builds. All three badges reached
zero at the next sample, roughly 0.5 seconds later on the baseline and
0.4 seconds later after the refactor. A baseline diagnostic run lost
its virtual row after reloading at 220 and was repeated. The original
matrix and the follow-up both completed that traversal.

### Long collections

The separate three-tab checks used 1,008 Articles, 50 cursor continuations
and disabled optional assistant discovery. Both builds loaded every ID in
order, recorded first exposure for all Articles and passed all 48 count
checkpoints across desktop Expanded and portrait. Both finished with zero
unread. The paired runs shared CPU with other browser scenarios.

| Measure | Expanded before → after | Portrait before → after |
| --- | ---: | ---: |
| Peak document elements | 1,445 → 1,445 | 1,234 → 1,234 |
| Peak sampled JS heap, MiB | 39 → 51 | 35 → 37 |
| API requests | 543 → 542 | 542 → 539 |
| Timed traversal, seconds | 99.0 → 97.5 | 88.6 → 87.7 |
| Moving FPS | 52.1 → 52.6 | 58.3 → 57.8 |
| Wait p95, ms | 2,224 → 2,578 | 1,991 → 2,030 |

With no competing browser suites, the new desktop build repeated all
1,008 Articles at 60.0 FPS in 75.1 seconds with 38 MiB peak sampled heap,
538 requests and a 1,496 ms wait p95. All 24 checkpoints passed. The
desktop run cleared the 55 FPS target in isolation. Contended runs
remained below that target on both builds.

## Phase 5 lifecycle and dependency checks

The comparison uses the recorded Phase 4 five-worker run committed in
`835b62ec` and a fresh run of the same 21 scenarios with Axios 1.22.0.
The fixture, real Express routes, isolated SQLite copies, three-tab
count checks, delayed writes and active FPS definition are unchanged.

| Measure | Phase 4 | Phase 5 |
| --- | ---: | ---: |
| Matching checkpoints | 411/411 | 411/411 |
| API requests | 5,168 | 5,124 |
| Overview and Smart Folder count requests | 1,635 | 1,641 |
| Observation batches | 462 | 464 |
| Sum of timed traversals, seconds | 1,127.9 | 1,123.3 |
| Active moving FPS | 59.6 | 59.5 |
| Peak sampled JS heap, MiB | 38 | 37 |
| Count settling p95, ms | 4,228 | 4,229 |
| Continuous recovery, Expanded / portrait / Reader, ms | 4,905 / 5,154 / 1,623 | 4,520 / 4,748 / 1,830 |

All traversed IDs and reload prefixes matched. There were no out-of-scope
writes or browser HTTP errors. Read and passive Reader list runs sent no
read-state writes. All 8,166 submitted observation rows referenced Articles
with persisted first exposure. The small traffic and traversal differences
are within normal variation. Settling p95 and worst recovery still exceeded
the 2,000 and 3,000 ms targets. There were 172 session validation requests
over two seconds in this run, compared with 167 in Phase 4.

All 20 controlled rendering probes reached the last ID. At 5,000 Articles,
backward p95 measured 36 ms in Expanded, 43 ms in Headlines and 24 ms in
Reader. Headlines remains within its previously accepted range. Peak
document size was 1,355 elements and peak heap after GC was 24 MiB.
The ten 1,000-Article checks peaked at 1,395 elements, 10 MiB after GC
and 38 ms backward p95. Maximum drift was under 0.032 px.

Coverage overlapped the last breakpoint probes and the controlled
247-Article continuous-scroll check. The 1,023 px Reader fallback measured
51 ms backward p95 and continuous recovery took 2,359 ms. Isolated repeats
measured 27 ms and 1,274 ms respectively. The continuous repeat kept one
final visible Article unread until scrolled past, with a 16.7 ms frame p95.

Three fresh crawls added 480, 12 and zero Articles. In the separate
1,008-Article workload, both layouts used three tabs per
scenario and disabled optional assistant discovery. Desktop Expanded
and portrait ran concurrently without competing suites. All 48 count
checkpoints matched. Each loaded 50 cursor continuations, recorded first
exposure for all 1,008 IDs in order and finished at zero unread.

| Phase 5, 1,008 Articles | Expanded | Portrait |
| --- | ---: | ---: |
| Active moving FPS | 60.0 | 60.0 |
| Peak sampled JS heap, MiB | 37 | 36 |
| Timed traversal, seconds | 77.3 | 76.5 |
| API requests | 514 | 526 |
| Count settling p95, ms | 1,873 | 1,673 |

The Phase 4 long runs shared CPU with additional suites. Use the
isolated Phase 4 desktop repeat above for context when comparing timing.

All nine throttled full-app checks passed, including switching Smart
Folders with reads pending in Expanded, Reader and mobile portrait.
The reading geometry and offline suites passed, including two-tab
coordination and service-worker-controlled recovery.

## Client architecture verification, Phase 6

The [client architecture guide](../../ARCHITECTURE.md) links operations
to their owners, tests and budgets. This phase changed documentation only.
The Phase 6 timings measure repeatability of the Phase 5 implementation.
The baseline is the recorded post-virtualization run at `877b1399`.

### Controlled rendering

All 20 scale probes reached the final ID. The suite covers three desktop
layouts at 5,000 Articles, five layouts at two widths at 1,000 Articles
and seven Reader breakpoint checks. Maximum drift was 0.03125 px.

| 5,000 Articles, baseline → Phase 6 | Expanded | Headlines | Reader |
| --- | ---: | ---: | ---: |
| Peak document elements | 1,354 → 1,355 | 1,207 → 1,208 | 939 → 940 |
| Heap after GC, MiB | 24 → 24 | 23 → 23 | 23 → 23 |
| Cumulative task time, ms | 9,397 → 9,126 | 5,126 → 5,170 | 8,941 → 9,300 |
| Backward p95, ms | 31 → 31 | 42 → 43 | 23 → 21 |

The accepted desktop Headlines exception remains limited to that layout
and workload. At 1,000 Articles, portrait Summary Bullets measured 44 ms
backward p95, then 38 and 36 ms in isolated repeats. The separate continuous probe with 247 Articles recovered
in 1,538 ms. One visible Article remained unread at the end of scrolling.

### Real API comparison

The original 21 Chromium scenarios used five workers and isolated SQLite
fixtures with real Express Article, Feed, overview and Smart Folder routes.
Settings and RSS input were controlled. Keep the extra Headlines scenarios
and diagnostic repeats out of these totals.

| Measure | `877b1399` | Phase 5 | Phase 6 |
| --- | ---: | ---: | ---: |
| Settled count checks passed | 411/411 | 411/411 | 411/411 |
| API requests | 5,223 | 5,124 | 5,168 |
| Overview and Smart Folder count requests | 1,696 | 1,641 | 1,677 |
| Observation batches | 472 | 464 | 460 |
| Sum of timed traversals, seconds | 1,052.3 | 1,123.3 | 1,135.2 |
| Active moving FPS | 58.6 | 59.5 | 59.6 |
| Peak sampled JS heap, MiB | 39 | 37 | 36 |
| Count settling p95, ms | 1,897 | 4,229 | 4,219 |
| Worst continuous recovery, ms | 1,872 | 4,748 | 5,193 |

Traversal time rose 7.9% from the audit baseline and requests fell 1.1%.
Both stayed within the 10% growth limit. All IDs and reload prefixes
matched. Read and passive Reader list runs issued no read-state writes.
Every one of the 8,170 observation rows referred to an Article with
persisted first exposure. No unexpected HTTP errors or out-of-scope
writes occurred in the matrix.

Latency remains outside the 2 s p95 and 3 s continuous recovery targets.
Expanded, portrait and Reader recovered in 4,298, 5,193 and 1,425 ms.
There were 171 session validations over two seconds while optional
inference discovery was timing out.

Two diagnostic rapid runs with assistant discovery disabled recovered
in 1,760 ms on Expanded and 2,389 ms in portrait. Neither had a session
validation over two seconds. Each submitted 492 read assignments. Expanded
used 241 sync requests, including 135 single assignments, versus 27 in
the original run. Portrait used 45 versus 29. An isolated Expanded repeat recovered
in 1,550 ms with 67 sync requests, one of which carried a single assignment. The
241-request spike did not repeat at that magnitude. These diagnostics
do not establish a general traffic improvement.

### Additional browser coverage

A fresh crawl from six fixture Feeds added 480 Articles, then 12 and
then zero. The final database contained 492 Articles, including 246 Hot.
The full-app checks used Chromium with 220 ms network latency and
isolated accounts. Switching from Everything to Heat during a 1.5 s
response delay and then to Limited preserved the 50-result cap and
both tabs' counts in Expanded, Headlines, Reader and mobile portrait.
All four recovered from offline mode with a single overview reload
after repeated online events. Opening an original while its row left
the rendered window also passed in these layouts and on tablet.

The additional checks covered a late 401 after signing back in, repeated
refresh during slow synchronization, a failed view-mode save followed
by a newer choice, simultaneous overview and Article failures followed
by retry, and delayed processing failure groups. Faults and out-of-order
group responses were injected. The reading geometry, IndexedDB and
service-worker recovery suites passed separately.

Six additional desktop Headlines scenarios covered unread, read, Category,
Everything, reloads and rapid traversal with assistant discovery disabled.
All 127 checkpoints matched at 58.7 active moving FPS, 38 MiB sampled
heap and 1,877 ms settling p95. Read issued no read-state writes.
The first harness expected an end-panel button that Headlines omits.
The five writing scenarios were rerun with the sidebar action after
verifying every ID and the contiguous unread suffix of 12 or 13 Articles.
The Category run left all 246 other Articles unread. The rapid run's
first matching bottom check took 1,279 ms. Its 5,478 ms total includes
deliberate pauses and explicit completion, so it is excluded from the
continuous recovery comparison.

Both three-tab runs at 1,008 Articles loaded all IDs in order, recorded
all exposures and reached zero unread after 50 cursor continuations.
All 48 checkpoints matched. Assistant discovery was disabled. The runs
overlapped the additional Headlines checks.

| 1,008 Articles, Phase 5 → Phase 6 | Expanded | Portrait |
| --- | ---: | ---: |
| Active moving FPS | 60.0 → 59.7 | 60.0 → 59.9 |
| Peak sampled JS heap, MiB | 37 → 36 | 36 → 38 |
| Timed traversal, seconds | 77.3 → 80.3 | 76.5 → 77.2 |
| API requests | 514 → 541 | 526 → 509 |
| Count settling p95, ms | 1,873 → 1,714 | 1,673 → 1,486 |

## Background validation and automatic replay follow-up

Reused the 21-scenario matrix with five Chromium workers and optional
assistant discovery enabled. The comparison used the CI hostname build,
the same isolated Express routes, 492-Article fixtures and delayed final
writes. Server tests ran separately on the same host. The comparison
excluded concurrent client coverage and unrelated browser jobs.

| Measure | Phase 6 | After |
| --- | ---: | ---: |
| Settled checkpoints | 411/411 | 411/411 |
| Count settling p95, ms | 4,219 | 1,849 |
| Continuous recovery, Expanded / portrait / Reader, ms | 4,298 / 5,193 / 1,425 | 2,354 / 2,172 / 1,636 |
| API requests | 5,168 | 4,885 |
| Count requests | 1,677 | 1,613 |
| Sync requests for 7,107 assignments | 604 | 550 |
| Observation batches | 460 | 461 |
| Sum of timed traversals, seconds | 1,135.2 | 1,039.5 |
| Moving FPS across active runs | 59.6 | 59.7 |
| Peak sampled JS heap, MiB | 36 | 42 |

All expected IDs, persisted states and reload prefixes matched. No
out-of-scope writes occurred. The Read and passive Reader scenarios
issued no read-state writes. All 8,162 observation rows referenced
Articles with persisted first exposure.

All 861 identity-only validations finished within 93 ms, with a 14 ms
p95. Of the 93 full validations at startup or reload, 51 took over two
seconds. Those requests still discover assistant capabilities. Neither
identity validation nor the account check before sending was removed.

A separate run overlapping client coverage, builds and other browser
work also passed all 411 checks. It missed the timing targets at 47.9
active FPS, 3,254 ms settling p95 and 4,194 ms worst recovery. The timing
targets describe the comparison workload. They are not a guarantee under
CPU contention.

With assistant discovery disabled, a paired diagnostic replay sent
the same 492 assignments per layout in 40 Expanded and 24 portrait
requests, down from 241 and 45. A separate Expanded run used 40
requests, down from 67. None of the three runs sent single-assignment
batches. Recovery took 1,949 ms, 2,129 ms and 2,128 ms respectively.
The portrait timing measures the total and peer tabs. See the menu
sampling caveat below.

The 1,008-Article runs traversed all IDs in order, recorded all first
exposures and finished at zero unread. All 48 count checks passed.
Expanded and portrait measured 58.8 and 59.2 FPS, 38 and 36 MiB peak
heap and 1,966 and 1,772 ms settling p95. These runs overlapped mobile
diagnostics and server tests.

### Mobile menu sampling

In the paired diagnostic, the first portrait menu sample about 2.1 s
after scrolling showed Heat 4, Cold 4 and Limited 8 while the database,
total and peer tabs showed zero. All were zero after refresh. That run
did not sample the menu a second time before refreshing, so it cannot
establish how long those badges would have remained stale. This sample
is outside both 411-check matrices.

Eight additional portrait runs repeated the menu check three times
before refreshing. All 48 checkpoints matched, including the first
bottom sample on each run. Four sequential runs recovered in 1.62–2.16 s.
Four concurrent portrait runs recovered in 2.60–3.17 s. Preserve the
first menu sample alongside later samples when investigating this race.

## Saved-session startup, Phases 1–3

Local production builds used Chromium and the real Express authentication,
settings, overview and Article routes with an isolated 492-Article SQLite
fixture, completed onboarding and a last-used selection. Measure navigation
to the first animation frame with a nonempty Article card or accessible
Reader selection. Use a new context per pair, then navigate again. Desktop
used 1440 × 910 without a service worker. Mobile used 390 × 844 with the
PWA enabled, 220 ms latency and 1.5 MB/s down, 0.5 MB/s up. The delayed
inference run used a local endpoint that stalled during discovery.

| Median of three pairs per condition | a0eccfa2 | Phases 1–3 | Target |
| --- | ---: | ---: | ---: |
| Expanded first visit | 1,376 ms | 599 ms | ≤750 ms |
| Expanded repeat | 643 ms | 384 ms | ≤400 ms |
| Mobile first visit | 2,213 ms | 2,019 ms | ≤1,500 ms (missed) |
| Mobile repeat | 1,271 ms | 674 ms | ≤800 ms |
| Expanded first visit with stalled inference | 4,109 ms | 583 ms | ≤1,000 ms and ≤100 ms added |

Each of the 24 navigations per build recorded one settings request and one
initial Article page. Capability discovery can finish after the measurement.
Single first-visit checks for Reader, Headlines and 820 px tablet changed
from 1,496 / 1,453 / 1,228 ms to 478 / 607 / 608 ms. The small samples
show local performance and cannot establish a production percentile.

Cold mobile still spent a median 1,435 ms before requesting Articles,
479 ms fetching them and 103 ms rendering them (independent medians).
The shell assets and session requests overlapped. Investigate initial
asset delivery separately. The continuous browser regression holds
overview and capabilities until the first Article appears and checks for
a duplicate initial page when navigation becomes available.

### Startup regression workload

All 19 throttled full-application checks passed, including switching Smart
Folders with a pending write, cross-tab reconciliation, logout, reconnect
and failure recovery. The offline checks covered service-worker cold start,
reload and replay. The controlled 247-Article run recovered in 1,728 ms
with the final visible Article unread. All 20 rendering probes reached
the last ID. At 5,000 Articles, peak list elements were 1,378 / 1,231 /
963 in Expanded / Headlines / Reader. Backward p95 was 36 / 70 / 33 ms.
Headlines exceeded both the 40 ms goal and the prior 39–45 ms range.

Three crawl passes added 480 / 12 / 0 Articles and ended at 246 Hot.
The embedding endpoint returned HTTP 503 during the crawl, so these checks
establish ingestion and counts only. The two 1,008-Article runs passed
48/48 checkpoints, with 53.8 / 58.5 moving FPS and 2,190 / 2,242 ms
settling p95 for Expanded / portrait.

The 21-scenario scrolling matrix used controlled account settings and real
Article, identity, overview and Smart Folder routes. It measures continued
reading separately from the full application's capability requests. A
busy-host run passed 411/411 checkpoints with no unrelated writes, 50.8
active FPS, 6,154 requests, 1,231.5 s of timed traversal, 2,426 ms active
settling p95 and 6,943 / 3,557 / 3,442 ms continuous recovery for
Expanded / portrait / Reader. These timings missed the reading budgets.

The repeat matrix reached 411/411 after rerunning mobile refresh. On two
attempts, immediately following the 220-Article reload checkpoint, the
driver could not find a row to scroll into view. The 20 reloaded IDs
matched on both attempts. A diagnostic run logged all three correct
prefixes, never needed its extra row retry and finished at zero unread.
The transient missing row remains unexplained. The repeat measured 46.9
active FPS, 6,332 requests, 1,301.0 s, 2,486 ms active settling p95 and
5,561 / 3,421 / 10,530 ms recovery. The host remained busy throughout.
Three more 5,000-Article Headlines probes measured 65 / 71 / 66 ms
backward p95. Six real API Headlines scenarios passed 127/127 checkpoints
with 2,129 ms active settling p95 and 6,055 ms rapid recovery.

A final side-by-side rapid run paired the previous and updated production
clients on the same host, with separate databases. Each passed 9/9 checks.
Total traversal changed from 108.9 to 110.8 s, API requests from 716 to
687 and moving FPS from 52.2 to 51.9. Recovery increased from 2,262 to
3,603 ms in Expanded, 2,017 to 2,769 ms in portrait and 1,688 to 1,764 ms
in Reader. Expanded exceeded 3 s. One pair per layout cannot establish
causality or rule out a regression.

## Reload and rapid scrolling follow-up

### Reproducing the mobile failure

Both failed traces had 275 unread Articles after the second reload. Original
positions 98 and 99 (zero based) were still unread, followed by 219, 220
and onward. The driver subtracted 98 from 220 and requested virtual row
122. The correct row for that Article was 3. All 20 returned IDs agreed
with the database. The revised traversal locates the next target by ID in
the current unread list and visits the retained prefix. The
[mobile regression](README.md#large-unread-collection-benchmark) recreates
the gap and checks every ID through the next page. Three final runs passed.

The browser also exposed an abandoned IndexedDB lease on reload. Automatic
actions stayed pending with zero attempts while the toolbar showed the
optimistic count. The two-tab regression failed before the change and
passed with the [account lock](../../src/store/README.md). It checks
live exclusion, immediate recovery on reload and legacy lease protection.

### Paired rapid traversal

The comparison used the uncommitted startup implementation as the before
build. Each pair ran the same 492-Article layout concurrently on isolated
databases. The last 60 reads had 350 ms added latency. Recovery includes
the bottom interaction and agreement with both peer tabs.

| Layout | Recovery before | Recovery after | Unread in database when movement stopped, before → after |
| --- | ---: | ---: | ---: |
| Expanded | 3,325 ms | 3,122 ms | 58 → 30 |
| Portrait | 3,034 ms | 1,786 ms | 37 → 19 |
| Reader | 3,174 ms | 2,167 ms | 31 → 9 |

Both builds passed all nine settled checks. Total traversal changed from
115.6 to 113.9 seconds and moving FPS from 50.3 to 50.2. The faster queue
drain used 111 sync requests versus 62. Total traffic rose from 686 to
764 requests (+11.4%). That exceeds 10% in this small comparison.
Expanded exceeded the three-second target by 122 ms. One pair per layout
cannot establish a percentile.

The final startup rerun used the same conditions as the startup table.
Expanded measured 858 / 494 ms and portrait 2,180 / 770 ms on first /
repeat visits. Stalled inference measured 882 ms. Only repeat portrait
and stalled inference met their targets in this run. Each of 24 navigations
had one settings request and one first page. A subsequent Headlines
arrival check used `newerThanArticleId`. The real API host shared CPU with
other processes, so the timings should be compared alongside functional
checks and repeated under controlled load.

### Full regression matrix

| Five concurrent browser workers | Startup implementation, two runs | Final build |
| --- | ---: | ---: |
| Settled checkpoints | 411 / 411 each, repeat needed a mobile rerun | 411 / 411 first attempt |
| Active settling p95 | 2,426 / 2,486 ms | 2,229 ms |
| Continuous recovery, Expanded | 6,943 / 5,561 ms | 7,187 ms |
| Continuous recovery, portrait | 3,557 / 3,421 ms | 3,865 ms |
| Continuous recovery, Reader | 3,442 / 10,530 ms | 5,223 ms |
| Timed traversals | 1,231.5 / 1,301.0 s | 1,287.8 s |
| Requests | 6,154 / 6,332 | 6,502 |
| Moving FPS across active runs | 50.8 / 46.9 | 46.2 |

Time and traffic stayed within 10% of the two busy startup runs. Both
exceeded the older low-contention reference of 1,039.5 s and 4,885 requests.
The two-second settling and three-second rapid targets remain open under
load. In Expanded, 93 Articles were still shown as unread locally when
motion stopped. The batching change only accelerates work after durable
enqueue. These measurements do not establish a uniform speedup.

All three refresh scenarios matched the database after 100, 220 and 400
Articles. Read and passive Reader views made no read assignments.
A new crawl with optional inference disabled added 480 / 12 / 0 Articles,
ending at 246 Hot. Headlines passed 127/127 checks with 1,944 ms active
settling p95. The Headlines rapid run took 7,379 ms including two fixed
waits totaling 4 s and explicit completion of 12 visible Articles.

All 20 rendering probes reached the last ID. At 5,000 Articles, Expanded /
Headlines / Reader measured 64 / 42 / 25 ms backward p95, at most 1,378
list elements, 24 MiB heap and 0.04 px drift. Expanded measured 70 ms on
repeat. The 247-Article controlled runs recovered in 1,321 ms (paced) and
1,738 ms (continuous). Each preserved the final visible Article. All 19
throttled scenarios passed, including folder switching with pending writes.

Running one rapid scenario at a time with the same two peer tabs and
delayed writes gave 1,594 ms Expanded, 2,342 ms portrait and 1,760 ms
Reader recovery. All nine checkpoints passed. The two 1,008-Article final
traversals passed 48/48 checks, persisted every read and first exposure,
and ended at zero unread. Expanded / portrait measured 56.9 / 59.0 FPS,
38 / 37 MiB peak heap and 1,988 / 1,979 ms settling p95. An interim
portrait run overlapping client coverage recorded all reads but missed
one first exposure. That discrepancy did not recur in the final run.

## Cold startup, Phase 4

Repeated the [saved-session procedure](#saved-session-startup-phases-13)
against `f0bdcee3` and the production build with [asset negotiation](../../BUNDLE_SIZE.md#cold-startup-and-asset-delivery).
For the primary comparison, alternate which build runs first each round.
Use six fresh contexts per layout and build, each followed by a second
navigation. Each of the 48 navigations had one startup settings request
and one initial Article page. Capability checks and arrival checks were
counted separately. Mobile returned under service-worker control. Desktop
automation used request routing, which disables Chromium's HTTP cache.
The desktop repeat measures a second navigation in the same session.

| Median to first Article | f0bdcee3 | Phase 4 | Target |
| --- | ---: | ---: | ---: |
| Expanded first visit | 496.5 ms | 482.5 ms | ≤750 ms |
| Expanded repeat | 351 ms | 319.5 ms | ≤400 ms |
| Portrait PWA first visit | 2,043 ms | 1,501.5 ms | ≤1,500 ms |
| Portrait PWA repeat | 735 ms | 697.5 ms | ≤800 ms |

The mobile cold median fell 26.5%. Three of six visits met the target,
with a range of 1,430–1,555 ms. The desktop cold samples overlap.
On cold portrait visits the browser started fetching AppShell around
256 ms (previously 796 ms), painted content at 600 ms (820 ms) and
requested Articles at 1,092 ms (1,463 ms). These are independent medians.
Scripts and styles initiated before the first Article fell from 21 to 13
resources and from 944,093 to 257,318 encoded body bytes. Expanded fell
from 19 to 15 and from 974,558 to 263,465 bytes. Resource Timing excludes
headers, HTML, API payloads and later worker installation from this measure.
The guest check loaded the sign-in form without requesting the reading
shell or Articles. Both encodings of all 114 scripts and styles decoded
to their original bytes.

### Additional samples and limitations

During the initial busy run mobile first visits changed from 2,149 to
1,701 ms and Expanded from 875 to 939 ms. That interim build deferred
registration but did not claim the first client. The offline test caught
this. Restoring explicit Workbox activation and client claiming changed
only the generated service worker and Workbox runtime. The offline suite
and all 19 throttled scenarios passed after the correction.

The host exhausted memory during the five-worker reading run. A Node
process was killed and local inference became unavailable. The six-round
comparison above used the same quieter conditions for both builds.
In a separate 24-navigation check of the corrected build, Expanded measured
485 / 281 ms, portrait 1,525 / 651 ms and Expanded with deliberately
stalled inference 475 ms (target ≤1,000 ms and ≤100 ms added). Single cold
Reader, Headlines and 820 px tablet samples measured 443 / 562 / 539 ms.
These local samples do not establish production percentiles.

### Reading regression checks

The fresh crawl added 480 / 12 / 0 Articles and ended at 246 Hot. The
two 1,008-Article traversals passed 48/48 checkpoints and persisted every
read and first exposure. Expanded / portrait measured 59.9 / 60 FPS,
39 / 37 MiB peak heap and 1,880 / 1,692 ms count settling p95. All 20
rendering probes reached the final ID. At 5,000 Articles, Expanded /
Headlines / Reader measured 34 / 44 / 26 ms backward p95, at most
1,379 list elements, 24 MiB heap and 0.04 px drift. The 247-Article
paced and continuous checks recovered in 1,267 and 1,469 ms and preserved
the final visible Article.

Headlines passed 127/127 checkpoints with 1,685 ms active settling p95.
Its rapid case took 5,718 ms including four seconds of fixed waits and
explicit completion of the 13 visible Articles. With one rapid scenario
at a time, two peer tabs and delayed writes, Expanded / portrait / Reader
recovered in 1,575 / 2,132 / 1,770 ms (previously 1,594 / 2,342 / 1,760).
All nine checkpoints passed.

The first five-worker run timed out on three Reader cases. A mobile
refresh checkpoint still disagreed with the database after 21.9 s during
memory pressure. The bottom and reload checks subsequently matched at
zero. Repeating the matrix with two workers passed 411/411 settled
checkpoints across 21 cases, including all four affected cases. A runner
disconnect split the repeat into 11 and 10 completed cases. Read and
passive Reader traversals issued no read assignments. Reloads after 100,
220 and 400 Articles preserved the unread sequence. Counts can still lag
during motion. Of 303 moving checkpoints, 264 initially had a mismatch.

| Reading matrix | Previous five workers | Phase 4 two workers |
| --- | ---: | ---: |
| Active settling p95 | 2,229 ms | 1,674 ms |
| Rapid Expanded / portrait / Reader (ms) | 7,187 / 3,865 / 5,223 | 1,988 / 1,624 / 1,525 |
| Timed traversals | 1,287.8 s | 1,000.5 s |
| Requests | 6,502 | 5,075 |
| Active moving FPS | 46.2 | 59.2 |

The matrix uses real Article and count routes with fixture session settings
and static file serving. Use the paired Express startup runs above to
assess compression. Different concurrency and host load prevent attributing
the matrix timing and traffic differences to Phase 4.
