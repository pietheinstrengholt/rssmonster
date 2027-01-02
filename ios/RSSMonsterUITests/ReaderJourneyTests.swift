import XCTest

final class ReaderJourneyTests: XCTestCase {
  @MainActor private func start(_ prefix: String) throws -> XCUIApplication {
    let run = ProcessInfo.processInfo.environment["RSS_READER_RUN"] ?? ""
    try XCTSkipUnless(
      run.range(of: "^[0-9]{6,14}$", options: .regularExpression) != nil,
      "Requires disposable readerLibrary users")
    continueAfterFailure = false
    let app = XCUIApplication()
    if pad { XCUIDevice.shared.orientation = .landscapeLeft }
    let username = prefix + run + (pad ? "pad" : "phone")
    let port = prefix == "manage" ? "18764" : ProcessInfo.processInfo.environment["RSS_TEST_PORT"] ?? "18762"
    let server = "http://127.0.0.1:\(port)/api"
    app.launchArguments = [
      "-server", server, "-username", username, "-autoRead", "NO", "-compact", "NO",
    ]
    app.launch()
    let password = app.secureTextFields.firstMatch
    if !password.waitForExistence(timeout: 3) {
      // A restored Keychain session can resume inside a Feed or the Reader.
      returnToLibrary(app)
      if app.buttons["Settings"].exists { return app }
    }
    XCTAssertTrue(password.waitForExistence(timeout: 5))
    XCTAssertEqual(app.textFields.firstMatch.value as? String, server)
    XCTAssertEqual(app.textFields["Username"].value as? String, username)
    password.tap()
    if pad { _ = app.keyboards.firstMatch.waitForExistence(timeout: 2) }
    password.typeText("fixture\n")
    let decline = app.buttons["Not Now"].firstMatch
    if decline.waitForExistence(timeout: 7) {
      decline.tap()
      if !decline.waitForNonExistence(timeout: 2) { decline.tap() }
      XCTAssertTrue(decline.waitForNonExistence(timeout: 5))
    }
    if !pad, app.navigationBars.buttons.firstMatch.exists, !app.buttons["Settings"].exists {
      back(app)
    }
    XCTAssertTrue(app.buttons["Settings"].firstMatch.waitForExistence(timeout: 8))
    return app
  }

  @MainActor private var pad: Bool { UIDevice.current.userInterfaceIdiom == .pad }
  @MainActor private func tap(_ title: String, _ app: XCUIApplication) {
    let b = app.buttons[title].firstMatch
    XCTAssertTrue(b.isHittable || b.wait(for: \.isHittable, toEqual: true, timeout: 7), title)
    b.tap()
  }
  @MainActor private func capture(_ name: String) {
    Thread.sleep(forTimeInterval: 0.45)
    let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }
  @MainActor private func back(_ app: XCUIApplication) {
    if !pad { app.navigationBars.buttons.firstMatch.tap() }
  }

  @MainActor func testSubscriptions() throws {
    let app = try start("subs")
    tap("Import OPML", app)
    XCTAssertTrue(app.buttons["Choose OPML File"].waitForExistence(timeout: 5))
    tap("Cancel", app)
    func add(_ url: String, _ name: String, _ title: String) {
      tap("Add Feed", app)
      let field = app.textFields["Feed URL"].firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      XCTAssertFalse(app.buttons["Add"].firstMatch.isEnabled)
      field.tap()
      if pad { _ = app.keyboards.firstMatch.waitForExistence(timeout: 2) }
      field.typeText(url + "\n")
      XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 4))
      tap("New Category", app)
      let category = app.textFields["Category name"]
      XCTAssertTrue(category.waitForExistence(timeout: 4))
      category.tap()
      XCTAssertFalse(app.buttons["Create Category"].firstMatch.isEnabled)
      category.typeText(name + "\n")
      XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 4))
      tap("Create Category", app)
      XCTAssertTrue(category.waitForNonExistence(timeout: 5))
      capture("Add" + title)
      tap("Add", app)
      XCTAssertTrue(app.buttons[title].firstMatch.waitForExistence(timeout: 30))
    }
    tap("Add Feed", app)
    let invalid = app.textFields["Feed URL"].firstMatch
    invalid.tap()
    invalid.typeText("bad-url\n")
    XCTAssertFalse(app.buttons["Add"].firstMatch.isEnabled)
    XCTAssertTrue(app.staticTexts["Enter a full address, such as https://example.com/feed.xml."].waitForExistence(timeout: 4))
    capture("InvalidFeed")
    tap("Cancel", app)
    add("https://www.docker.com/feed/", "Technology", "Docker")
    add("https://www.nasa.gov/feed/", "Space", "NASA")
    capture("Subscriptions")
    tap("Add Feed", app)
    let url = app.textFields["Feed URL"].firstMatch
    url.tap()
    if pad { _ = app.keyboards.firstMatch.waitForExistence(timeout: 2) }
    url.typeText("https://www.docker.com/feed/\n")
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 4))
    tap("Add", app)
    XCTAssertTrue(
      app.staticTexts["You already subscribe to this Feed."].waitForExistence(timeout: 20))
    capture("Duplicate")
    tap("Cancel", app)
    app.terminate()
    app.launch()
    if app.buttons["Expand Technology"].waitForExistence(timeout: 2) {
      tap("Expand Technology", app)
    }
    tap("Docker", app)
    back(app)
    tap("Space", app)
    back(app)
    tap("Settings", app)
    for _ in 0..<3 {
      if app.buttons["Sign out"].firstMatch.isHittable { break }
      app.swipeUp()
    }
    tap("Sign out", app)
    XCTAssertTrue(app.secureTextFields.firstMatch.waitForExistence(timeout: 5))
  }

  // Run after testSubscriptions signs out and the local crawler has populated NASA.
  @MainActor func testPublisherReading() throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["RSS_READER_PUBLISHERS"] == "1")
    let app = try start("subs")
    if app.buttons["Expand Space"].exists { tap("Expand Space", app) }
    tap("NASA", app)
    let article = app.buttons.matching(NSPredicate(format: "value == 'unread'")).firstMatch
    XCTAssertTrue(article.waitForExistence(timeout: 8))
    capture("Publisher")
    article.tap()
    XCTAssertTrue(app.webViews.staticTexts.firstMatch.waitForExistence(timeout: 8))
    XCTAssertFalse(app.webViews.links["Today’s APOD"].firstMatch.isHittable)
    capture("PublishedStory")
    tap("Save", app)
    tap("Mark read", app)
    XCTAssertTrue(app.buttons["Mark unread"].firstMatch.waitForExistence(timeout: 5))
    back(app)
    back(app)
    tap("Saved", app)
    let saved = app.buttons.matching(NSPredicate(format: "value == 'read, saved'")).firstMatch
    XCTAssertTrue(saved.waitForExistence(timeout: 8))
    capture("PublishedBookmark")
    saved.tap()
    tap("Unsave", app)
    tap("Mark unread", app)
    XCTAssertTrue(app.buttons["Mark read"].firstMatch.waitForExistence(timeout: 5))
  }

  @MainActor func testReading() throws {
    let app = try start("walk")
    func row(_ title: String) -> XCUIElement {
      app.buttons.matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
    }
    func expectCount(_ title: String, _ value: Int) {
      let button = app.buttons.matching(
        NSPredicate(
          format: "label == %@ AND value MATCHES %@", title,
          title == "Unread" ? "\(value), (Grouped by event|Individual articles)" : String(value))
      ).firstMatch
      XCTAssertTrue(button.waitForExistence(timeout: 6), "Expected \(title) \(value)")
    }
    func search(_ query: String) {
      let field = app.textFields["Search articles"].firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      field.tap()
      field.typeText(query + "\n")
    }
    let first = row("Sky notes 001")
    let second = row("Sky notes 002")
    expectCount("Unread", 206)
    tap("Observatory", app)
    tap("Filter & Sort", app)
    tap("Newest first", app)
    tap("All articles", app)
    tap("Done", app)
    XCTAssertTrue(first.waitForExistence(timeout: 6))
    first.tap()
    tap("Save", app)
    tap("Mark read", app)
    XCTAssertTrue(app.buttons["Mark unread"].waitForExistence(timeout: 5))
    capture("Bookmark")
    back(app)
    back(app)
    expectCount("Unread", 205)
    expectCount("Saved", 1)
    tap("Saved", app)
    XCTAssertTrue(first.waitForExistence(timeout: 6))
    XCTAssertFalse(second.exists)
    capture("Saved")
    back(app)
    tap("Search articles", app)
    search("Sky notes 001")
    XCTAssertTrue(first.waitForExistence(timeout: 6))
    app.segmentedControls.buttons["Saved"].firstMatch.tap()
    XCTAssertTrue(first.waitForExistence(timeout: 6))
    capture("SavedSearch")
    app.segmentedControls.buttons["Unread"].firstMatch.tap()
    XCTAssertTrue(first.waitForNonExistence(timeout: 5))
    tap("Clear", app)
    search("unknownwordxyz")
    XCTAssertTrue(app.staticTexts["No results"].firstMatch.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Search All Feeds"].firstMatch.exists)
    tap("Clear Search", app)
    XCTAssertTrue(app.buttons["Clear"].firstMatch.waitForNonExistence(timeout: 3))
    tap("Search field", app)
    tap("Author", app)
    search("Robin")
    XCTAssertTrue(second.waitForExistence(timeout: 6))
    XCTAssertFalse(row("Sky notes 003").exists)
    capture("Author")
    back(app)
    tap("Settings", app)
    let scrollSetting = app.switches["Mark as read while scrolling"].firstMatch
    if scrollSetting.value as? String == "1" {
      scrollSetting.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
    }
    if !app.buttons["Sync & Offline"].isHittable { app.buttons["Reader appearance"].swipeUp() }
    tap("Sync & Offline", app)
    app.switches["Automatic downloads"].firstMatch.swipeUp()
    if !app.buttons["Saved snapshot"].isHittable { app.staticTexts["Storage"].firstMatch.swipeUp() }
    tap("Saved snapshot", app)
    tap("Download Saved", app)
    XCTAssertTrue(first.waitForExistence(timeout: 6))
    capture("Offline")
    first.tap()
    XCTAssertTrue(app.webViews.staticTexts["Sky notes 001"].waitForExistence(timeout: 6))
    capture("OfflineReader")
    app.terminate()
    app.launch()
    if !pad {
      for _ in 0..<2 where !app.buttons["Settings"].exists {
        app.navigationBars.buttons.firstMatch.tap()
      }
    }
    XCTAssertTrue(app.buttons["Settings"].firstMatch.waitForExistence(timeout: 7))
    expectCount("Saved", 1)
    tap("Saved", app)
    first.tap()
    tap("Unsave", app)
    tap("Mark unread", app)
    back(app)
    back(app)
    expectCount("Unread", 206)
    tap("Observatory", app)
    XCTAssertTrue(first.waitForExistence(timeout: 5))
    first.tap()
    for number in 2...22 {
      tap("Next article", app)
      let headline = String(format: "Sky notes %03d", number)
      XCTAssertTrue(app.webViews.staticTexts[headline].firstMatch.waitForExistence(timeout: 8), headline)
    }
    back(app)
    XCTAssertTrue(row("Sky notes 022").wait(for: \.isHittable, toEqual: true, timeout: 6))
    capture("ReadingPosition")
    back(app)
    tap("All Feeds", app)
    back(app)
    tap("Observatory", app)
    XCTAssertTrue(first.wait(for: \.isHittable, toEqual: true, timeout: 6))
    first.swipeUp()
    XCTAssertFalse(app.buttons["Undo"].waitForExistence(timeout: 1))
    back(app)
    expectCount("Unread", 206)
    tap("Settings", app)
    if scrollSetting.value as? String != "1" {
      scrollSetting.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
    }
    tap("Done", app)
    tap("Science", app)
    XCTAssertTrue(first.waitForExistence(timeout: 6))
    first.swipeUp()
    XCTAssertTrue(app.buttons["Undo"].waitForExistence(timeout: 5))
    capture("Scroll")
    let x = pad ? 0.39 : 0.48
    for _ in 0..<18 {
      if row("Sky notes 205").exists { break }
      let source = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.79))
      let target = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.24))
      source.press(
        forDuration: 0.05, thenDragTo: target, withVelocity: XCUIGestureVelocity(rawValue: 2450),
        thenHoldForDuration: 0)
    }
    capture("Momentum")
    let currentRows = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Sky notes'"))
      .allElementsBoundByIndex
    XCTAssertFalse(currentRows.isEmpty)
    XCTAssertTrue(currentRows.contains { ($0.value as? String) == "unread" })
    app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.36)).press(
      forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.73))
    )
    back(app)
    tap("Ocean", app)
    XCTAssertTrue(row("Tides and currents").waitForExistence(timeout: 5))
    capture("Control")
  }

  @MainActor private func returnToLibrary(_ app: XCUIApplication) {
    if pad {
      if app.buttons["Show Sidebar"].firstMatch.isHittable { tap("Show Sidebar", app) }
      return
    }
    for _ in 0..<2 where !app.buttons["Settings"].exists && app.buttons["BackButton"].exists {
      back(app)
    }
  }

  @MainActor func testScrollUndo() throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["RSS_SCROLL_TEST"] == "1")
    let app = try start("walk")
    tap("Settings", app)
    let control = app.switches["Mark as read while scrolling"].firstMatch
    if control.value as? String != "1" {
      control.coordinate(withNormalizedOffset: CGVector(dx: 0.94, dy: 0.5)).tap()
    }
    tap("Done", app)
    tap("Observatory", app)
    let first = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Sky notes 001'")).firstMatch
    XCTAssertTrue(first.waitForExistence(timeout: 8))
    var firstCount = 0
    for n in 1...2 {
      let x = pad ? 0.39 : 0.5
      let start = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.84))
      let end = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.22))
      start.press(forDuration: 0.07, thenDragTo: end,
        withVelocity: XCUIGestureVelocity(rawValue: 1500), thenHoldForDuration: 0.28)
      XCTAssertTrue(app.buttons["Undo"].firstMatch.waitForExistence(timeout: 5))
      let notice = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Marked read · '")).firstMatch
      XCTAssertTrue(notice.waitForExistence(timeout: 4))
      let value = try XCTUnwrap(Int(notice.label.split(separator: " ").last ?? ""))
      XCTAssertGreaterThan(value, firstCount)
      firstCount = value
      capture("Pass\(n)")
    }
    tap("Undo", app)
    back(app)
    let all = app.buttons.matching(NSPredicate(format: "label == 'Unread' AND value BEGINSWITH '206,'")).firstMatch
    XCTAssertTrue(all.waitForExistence(timeout: 8))
    capture("Restored")
  }

  @MainActor func testFeedHeading() throws {
    let app = try start("walk")
    let feed = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Observatory'")).firstMatch
    XCTAssertTrue(feed.waitForExistence(timeout: 5))
    let name = feed.label
    feed.tap()
    let first = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Sky notes 001'")).firstMatch
    XCTAssertTrue(first.waitForExistence(timeout: 8))
    let title = app.navigationBars.staticTexts[name].firstMatch
    XCTAssertFalse(title.exists)
    capture("FeedHeading")
    let x = first.frame.midX / app.frame.width
    let lower = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.78))
    let upper = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.36))
    lower.press(forDuration: 0.05, thenDragTo: upper, withVelocity: .slow, thenHoldForDuration: 0.25)
    XCTAssertTrue(title.waitForExistence(timeout: 5))
    capture("ScrolledFeed")
    upper.press(forDuration: 0.05, thenDragTo: lower)
    XCTAssertTrue(title.waitForNonExistence(timeout: 5))
  }

  @MainActor func testAccessibleSearch() throws {
    if !pad { XCUIDevice.shared.orientation = .portrait }
    let app = try start("walk")
    app.launchArguments += [
      "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"
    ]
    app.launch()
    returnToLibrary(app)
    defer { if !pad { XCUIDevice.shared.orientation = .portrait } }
    let searchButton = app.buttons["Search articles"].firstMatch
    XCTAssertTrue(searchButton.waitForExistence(timeout: 5))
    let sidebarSearchHeight = searchButton.frame.height
    if pad {
      let updated = app.staticTexts["sidebar.updated"].firstMatch
      XCTAssertTrue(updated.waitForExistence(timeout: 8))
      XCTAssertTrue(updated.label.contains("Updated"))
      XCTAssertLessThanOrEqual(updated.frame.height, sidebarSearchHeight)
      XCTAssertLessThanOrEqual(updated.frame.maxY, app.buttons["Refresh"].firstMatch.frame.minY)
    }
    capture("LargeLibrary")
    tap("Search articles", app)
    let field = app.textFields["Search articles"].firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    // Both controls use body text. A wrapped sidebar label adds another full line.
    XCTAssertLessThan(sidebarSearchHeight, field.frame.height * 1.5)
    field.tap()
    field.typeText("Sky notes 001\n")
    let summary = app.staticTexts["Search result summary"].firstMatch
    XCTAssertTrue(summary.waitForExistence(timeout: 6))
    XCTAssertTrue(summary.label.contains("Sky notes 001"))
    let result = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Sky notes 001'")).firstMatch
    XCTAssertTrue(result.wait(for: \.isHittable, toEqual: true, timeout: 6))
    XCTAssertLessThanOrEqual(app.buttons["Search field"].firstMatch.frame.maxX, field.frame.minX)
    XCTAssertLessThanOrEqual(field.frame.maxX, app.buttons["Clear"].firstMatch.frame.minX)
    XCTAssertTrue(app.buttons["Scope"].firstMatch.isHittable)
    capture("LargeSearch")
    if !pad {
      result.tap()
      XCTAssertTrue(app.webViews.staticTexts["Sky notes 001"].firstMatch.waitForExistence(timeout: 8))
      back(app)
      XCTAssertTrue(result.waitForExistence(timeout: 5))
      XCTAssertFalse(app.keyboards.firstMatch.exists)
      capture("ReturnedSearch")
    }
    if !pad {
      XCUIDevice.shared.orientation = .landscapeLeft
      XCTAssertTrue(result.wait(for: \.isHittable, toEqual: true, timeout: 6))
      capture("LandscapeSearch")
    }
  }

  @MainActor func testDiscovery() throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["RSS_DISCOVERY_TEST"] == "1")
    let app = try start("discover")
    func match(_ title: String) -> XCUIElement {
      app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", title)).firstMatch
    }
    func hit(_ el: XCUIElement) {
      XCTAssertTrue(el.wait(for: \.isHittable, toEqual: true, timeout: 6), el.description)
      el.tap()
    }
    func toggle(_ name: String) {
      let control = app.switches[name].firstMatch
      XCTAssertTrue(control.waitForExistence(timeout: 5))
      control.coordinate(withNormalizedOffset: CGVector(dx: 0.94, dy: 0.5)).tap()
    }
    capture("Library")
    if !pad {
      tap("All Feeds", app)
      // A fixed sibling can overlap the large title during pull-to-refresh.
      let order = app.collectionViews.buttons["Reading order"].firstMatch
      XCTAssertTrue(order.wait(for: \.isHittable, toEqual: true, timeout: 8))
      app.swipeDown()
      XCTAssertTrue(order.wait(for: \.isHittable, toEqual: true, timeout: 8))
      back(app)
    }
    tap("Daily Briefing", app)
    let saturn = match("The long shadow")
    XCTAssertTrue(saturn.waitForExistence(timeout: 8))
    capture("Briefing")
    tap("Briefing preferences", app)
    capture("Preferences")
    hit(app.segmentedControls.buttons["24 hours"].firstMatch)
    tap("Save", app)
    back(app)
    tap("Settings", app)
    if !app.buttons["Your Interests"].isHittable { app.buttons["Reader appearance"].swipeUp() }
    tap("Your Interests", app)
    let astronomy = match("Astronomy")
    XCTAssertTrue(astronomy.waitForExistence(timeout: 6))
    capture("Interests")
    tap("Reading activity", app)
    toggle("Personalize from reading")
    capture("ReadingActivity")
    app.navigationBars["Reading activity"].buttons.firstMatch.tap()
    hit(astronomy)
    hit(app.segmentedControls.buttons["Muted"].firstMatch)
    capture("Topic")
    if pad {
      tap("Close interests", app)
    } else {
      app.navigationBars["Astronomy"].buttons.firstMatch.tap()
      app.navigationBars["Your Interests"].buttons.firstMatch.tap()
    }
    tap("Done", app)
    tap("Tags", app)
    let tag = match("astronomy")
    XCTAssertTrue(tag.waitForExistence(timeout: 5))
    capture("Tags")
    hit(tag)
    XCTAssertTrue(saturn.waitForExistence(timeout: 6))
    capture("Tagged")
    hit(saturn)
    XCTAssertTrue(app.webViews.staticTexts["AI summary"].firstMatch.waitForExistence(timeout: 6))
    Thread.sleep(forTimeInterval: 1.0)
    capture("Reader")
    app.webViews.firstMatch.swipeUp()
    capture("Related")
    hit(app.webViews.links.matching(NSPredicate(format: "label CONTAINS 'Story timeline'")).firstMatch)
    XCTAssertTrue(app.buttons["Other sources"].firstMatch.waitForExistence(timeout: 6))
    capture("Timeline")
    tap("Other sources", app)
    tap("Done", app)
    tap("Article info", app)
    capture("Inspector")
    hit(match("Mute feed"))
    capture("Mute")
    tap("Mute for 7 days", app)
    XCTAssertTrue(app.staticTexts["Feed muted for 7 days"].firstMatch.waitForExistence(timeout: 5))
    tap("Not interested", app)
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Not interested · Feedback saved'")).firstMatch.waitForExistence(timeout: 5))
    tap("More like this", app)
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'More like this · Feedback saved'")).firstMatch.waitForExistence(timeout: 5))
    if !app.buttons["Article quality"].isHittable { app.staticTexts["Why this article?"].firstMatch.swipeUp() }
    tap("Article quality", app)
    if !app.staticTexts["Ad-free"].firstMatch.isHittable { app.staticTexts["Overall"].firstMatch.swipeUp() }
    capture("Quality")
    tap("Edit tags", app)
    let field = app.textFields["Find or create a tag"].firstMatch
    hit(field)
    field.typeText("research\n")
    hit(match("Add “research”"))
    capture("EditTags")
    tap("Done", app)
    XCTAssertTrue(app.navigationBars["Edit tags"].waitForNonExistence(timeout: 5))
    tap("Close", app)
    back(app)
    returnToLibrary(app)
    tap("Downloads", app)
    XCTAssertTrue(saturn.waitForExistence(timeout: 6))
    app.terminate()
    app.launch()
    XCTAssertTrue(saturn.waitForExistence(timeout: 8))
    returnToLibrary(app)
    tap("Reconnect", app)
    XCTAssertTrue(app.buttons["Daily Briefing"].firstMatch.waitForExistence(timeout: 10))
  }

  @MainActor func testOfflineSync() throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["RSS_OFFLINE_TEST"] == "1")
    let app = try start("walk")
    let first = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Sky notes 001'")).firstMatch
    tap("Settings", app)
    if !app.buttons["Sync & Offline"].isHittable { app.buttons["Reader appearance"].swipeUp() }
    tap("Sync & Offline", app)
    let complete = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '206 articles'")).firstMatch
    XCTAssertTrue(complete.waitForExistence(timeout: 30))
    capture("Ready")
    app.navigationBars.buttons.firstMatch.tap()
    tap("Done", app)
    tap("Downloads", app)
    XCTAssertTrue(first.wait(for: \.isHittable, toEqual: true, timeout: 6))
    first.tap()
    XCTAssertTrue(app.webViews.staticTexts["Sky notes 001"].waitForExistence(timeout: 5))
    tap("Save", app)
    tap("Mark read", app)
    capture("OfflineEdits")
    app.terminate()
    app.launch()
    XCTAssertTrue(app.buttons["Unsave"].firstMatch.waitForExistence(timeout: 8))
    XCTAssertTrue(app.buttons["Mark unread"].firstMatch.exists)
    capture("OfflineRelaunch")
    returnToLibrary(app)
    tap("Search articles", app)
    let search = app.textFields["Search articles"].firstMatch
    search.tap()
    search.typeText("constellations\n")
    XCTAssertTrue(first.waitForExistence(timeout: 6))
    capture("LocalSearch")
    returnToLibrary(app)
    tap("Saved", app)
    XCTAssertTrue(first.waitForExistence(timeout: 5))
    capture("LocalSaved")
    returnToLibrary(app)
    tap("Reconnect", app)
    XCTAssertTrue(app.buttons["Downloads"].firstMatch.waitForExistence(timeout: 12))
    tap("Saved", app)
    XCTAssertTrue(first.waitForExistence(timeout: 6))
    XCTAssertEqual(first.value as? String, "read, saved")
    capture("Synced")
    returnToLibrary(app)
    tap("Downloads", app)
    XCTAssertTrue(first.wait(for: \.isHittable, toEqual: true, timeout: 6))
    first.tap()
    tap("Unsave", app)
    tap("Mark unread", app)
    XCTAssertTrue(app.buttons["Save"].firstMatch.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Mark read"].firstMatch.exists)
    capture("ReversedOffline")
    returnToLibrary(app)
    tap("Reconnect", app)
    XCTAssertTrue(app.buttons["Downloads"].firstMatch.waitForExistence(timeout: 12))
    tap("Observatory", app)
    XCTAssertTrue(first.waitForExistence(timeout: 6))
    XCTAssertEqual(first.value as? String, "unread")
    capture("ReversedOnline")
  }

  @MainActor func testNotifications() throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["RSS_NOTIFICATION_TEST"] == "1")
    let app = try start("walk")
    let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    func preferences() {
      tap("Settings", app)
      if !app.buttons["Notifications & Badges"].isHittable {
        app.buttons["Reader appearance"].swipeUp()
      }
      tap("Notifications & Badges", app)
    }
    func toggle(_ name: String) {
      let control = app.switches[name].firstMatch
      XCTAssertTrue(control.waitForExistence(timeout: 5))
      control.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
    }

    preferences()
    toggle("Unread app badge")
    let allow = board.buttons["Allow"].firstMatch
    if allow.waitForExistence(timeout: 4) { allow.tap() }
    toggle("New article alerts")
    capture("Notifications")
    app.navigationBars.buttons.firstMatch.tap()
    tap("Done", app)
    tap("All Feeds", app)
    XCUIDevice.shared.press(.home)
    capture("UnreadBadge")
    let banner = board.staticTexts["RSSMonster test delivery"].firstMatch
    XCTAssertTrue(banner.waitForExistence(timeout: 15))
    capture("NotificationBanner")
    banner.tap()
    XCTAssertTrue(app.navigationBars["Unread"].waitForExistence(timeout: 8))
    capture("OpenedUnread")
    back(app)
    preferences()
    toggle("New article alerts")
    toggle("Unread app badge")
    XCUIDevice.shared.press(.home)
    capture("BadgeCleared")
  }

  @MainActor func testManagement() throws {
    let app = try start("manage")
    func hit(_ name: String) { tap(name, app) }
    func screen(_ name: String) {
      Thread.sleep(forTimeInterval: 0.6)
      capture(name)
    }
    func settings(_ name: String) {
      let button = app.buttons[name].firstMatch
      Thread.sleep(forTimeInterval: 0.6)
      if !button.isHittable { app.swipeUp() }
      hit(name)
    }
    func waitButton(_ id: String) {
      XCTAssertTrue(
        app.buttons[id].firstMatch.wait(for: \.isHittable, toEqual: true, timeout: 10), id)
    }
    hit("Settings")
    settings("Manage feeds")
    waitButton("feed-Observatory")
    screen("Feeds")
    if !pad { hit("feed-Observatory") }
    waitButton("feed-health")
    screen("Editor")
    hit("feed-health")
    screen("Health")
    hit("Edit feed URL")
    Thread.sleep(forTimeInterval: 0.6)
    hit("Save")
    waitButton("feed-Observatory")
    hit("Done")
    settings("Smart Folders")
    waitButton("folder-Morning science")
    screen("Folders")
    if !pad { hit("folder-Morning science") }
    XCTAssertTrue(app.textFields["Folder name"].firstMatch.waitForExistence(timeout: 6))
    screen("Rules")
    hit("folder-category")
    hit("Technology")
    if pad {
      XCTAssertTrue(app.staticTexts["2 matching articles"].waitForExistence(timeout: 6))
    } else {
      waitButton("Preview 2 articles")
    }
    screen("Scoped")
    hit("folder-category")
    hit("Science")
    if !pad {
      hit("Preview 12 articles")
      screen("Preview")
      back(app)
    } else {
      XCTAssertTrue(app.staticTexts["12 matching articles"].waitForExistence(timeout: 5))
      screen("Preview")
    }
    hit("Save")
    waitButton("folder-Morning science")
    hit("Done")
    settings("Categories")
    waitButton("category-Science")
    screen("Categories")
    hit("category-Science")
    screen("Category")
    hit("Deep Space")
    hit("Earth & Ocean")
    hit("Move 2 Feeds")
    hit("Technology")
    screen("Move")
    hit("Move")
    waitButton("category-Science")
    hit("Done")
    settings("Import & Export OPML")
    screen("Transfer")
    hit("Export OPML")
    waitButton("Save to Files")
    screen("Export")
    hit("Cancel")
    let opml = #"""
      <?xml version="1.0" encoding="UTF-8"?><opml version="2.0"><head><title>News</title></head><body><outline text="Science"><outline type="rss" text="Observatory" xmlUrl="https://example.org/feed/0"/><outline type="rss" text="NASA" xmlUrl="https://www.nasa.gov/feed/"/></outline><outline text="Technology"><outline type="rss" text="Docker" xmlUrl="https://www.docker.com/feed/"/></outline></body></opml>
      """#
    UIPasteboard.general.setItems(
      [["public.utf8-plain-text": Data(opml.utf8)]], options: [.localOnly: true])
    hit("Import OPML")
    waitButton("Paste")
    hit("Paste")
    waitButton("Import 2 Feeds")
    screen("Import")
    hit("Import 2 Feeds")
    XCTAssertTrue(
      app.buttons["Export OPML"].firstMatch.wait(for: \.isHittable, toEqual: true, timeout: 30))
    screen("Imported")
    hit("Done")
    hit("Done")
    screen("Library")
    let folderButton = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Morning science'"))
      .firstMatch
    XCTAssertTrue(folderButton.waitForExistence(timeout: 6))
    folderButton.tap()
    XCTAssertTrue(
      app.buttons.matching(NSPredicate(format: "label CONTAINS 'Saturn'")).firstMatch
        .waitForExistence(timeout: 8))
    screen("Reading")
  }
}
