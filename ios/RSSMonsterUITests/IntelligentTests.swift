import XCTest

final class IntelligentTests: XCTestCase {
  @MainActor
  func testIntelligentReading() throws {
    try XCTSkipUnless(
      ProcessInfo.processInfo.environment["RSS_INTELLIGENT_TEST"] == "1",
      "Requires disposable irphone and irpad accounts on loopback")
    continueAfterFailure = false
    let app = XCUIApplication()
    let pad = UIDevice.current.userInterfaceIdiom == .pad
    if pad { XCUIDevice.shared.orientation = .landscapeLeft }
    let port = ProcessInfo.processInfo.environment["RSS_TEST_PORT"] ?? "18762"
    app.launchArguments = [
      "-server", "http://127.0.0.1:\(port)", "-username", pad ? "irpad" : "irphone",
      "-readOnScroll", "NO", "-autoRead", "NO", "-compact", "NO",
    ]
    app.launch()
    func tap(_ name: String) {
      let button = app.buttons[name].firstMatch
      XCTAssertTrue(button.wait(for: \.isHittable, toEqual: true, timeout: 6), name)
      button.tap()
    }
    func row(_ title: String) -> XCUIElement {
      app.buttons.matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
    }
    func capture(_ name: String) {
      Thread.sleep(forTimeInterval: 0.65)
      let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
      shot.name = name
      shot.lifetime = .keepAlways
      add(shot)
    }
    let password = app.secureTextFields.firstMatch
    if password.waitForExistence(timeout: 2) {
      password.tap()
      password.typeText("fixture")
      app.buttons["Connect"].tap()
      if app.buttons["Not Now"].waitForExistence(timeout: 4) { tap("Not Now") }
    }
    if !pad {
      for _ in 0..<2
      where !app.buttons["Settings"].exists && app.navigationBars.buttons.firstMatch.exists {
        app.navigationBars.buttons.firstMatch.tap()
      }
    }
    tap("Unread")
    let coverage = row("Event coverage, 6 articles")
    func sort(_ name: String, _ grouping: String = "Events") {
      tap("Filter & Sort")
      tap(name)
      tap(grouping)
      tap("Done")
      XCTAssertTrue(
        app.buttons.matching(
          NSPredicate(format: "label == 'Reading order' AND value == %@", "\(name), \(grouping)")
        )
        .firstMatch.waitForExistence(timeout: 6))
    }
    sort("Recommended")
    XCTAssertTrue(coverage.waitForExistence(timeout: 6))
    capture("Recommended")
    let last = row("From the archive · 38")
    XCTAssertFalse(last.exists)
    let x = pad ? 0.39 : 0.48
    for _ in 0..<12 {
      if last.isHittable { break }
      let source = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.79))
      let target = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.24))
      source.press(
        forDuration: 0.05, thenDragTo: target, withVelocity: XCUIGestureVelocity(rawValue: 2450),
        thenHoldForDuration: 0)
    }
    XCTAssertTrue(last.wait(for: \.isHittable, toEqual: true, timeout: 5))
    sort("Recommended")
    XCTAssertTrue(coverage.waitForExistence(timeout: 6))
    coverage.tap()
    tap("Other sources")
    capture("Sources")
    tap("All coverage")
    capture("Coverage")
    tap("Done")
    tap("Filter & Sort")
    capture("Filter")
    tap("Top Stories")
    tap("Done")
    XCTAssertTrue(coverage.waitForExistence(timeout: 6))
    capture("TopStories")
    sort("Quality & source trust")
    capture("Quality")
    tap("Filter & Sort")
    let filters = row("Quality filters")
    if !filters.isHittable { app.buttons["Oldest first"].firstMatch.swipeUp() }
    filters.tap()
    let slider = app.sliders["Overall quality"].firstMatch
    XCTAssertTrue(slider.waitForExistence(timeout: 5))
    slider.adjust(toNormalizedSliderPosition: 0.85)
    capture("Thresholds")
    app.navigationBars["Quality filters"].buttons.firstMatch.tap()
    tap("Cancel")
    sort("Newest first", "All articles")
    capture("Individual")
    app.terminate()
    app.launch()
    XCTAssertTrue(
      app.buttons.matching(
        NSPredicate(
          format: "label == 'Reading order' AND value == %@", "Newest first, All articles")
      ).firstMatch.waitForExistence(timeout: 8))
    capture("Restored")
    sort("Recommended")
    XCTAssertTrue(coverage.waitForExistence(timeout: 6))
    let saturn = row("long shadow")
    saturn.press(forDuration: 1)
    capture("Actions")
    tap("Mark event read")
    capture("Undo")
    tap("Undo")
    XCTAssertTrue(coverage.waitForExistence(timeout: 6))
    coverage.tap()
    tap("Other sources")
    row("Rings in the light").tap()
    XCTAssertTrue(app.buttons["Appearance"].firstMatch.waitForExistence(timeout: 6))
    XCTAssertTrue(
      app.webViews.staticTexts["Rings in the light of a distant sun"].waitForExistence(timeout: 6))
    capture("Reader")
    if !pad { app.navigationBars.buttons.firstMatch.tap() } else { saturn.tap() }
  }
}
