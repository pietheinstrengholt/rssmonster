import XCTest

final class EverydayTests: XCTestCase {
  @MainActor
  func testEverydayReading() throws {
    try XCTSkipUnless(
      ProcessInfo.processInfo.environment["RSS_DAILY_TEST"] == "1",
      "Requires disposable dailyphone and dailypad accounts on loopback")
    continueAfterFailure = false
    let app = XCUIApplication()
    let pad = UIDevice.current.userInterfaceIdiom == .pad
    if pad { XCUIDevice.shared.orientation = .landscapeLeft }
    app.launchArguments = [
      "-server", "http://127.0.0.1:18762", "-username", pad ? "dailypad" : "dailyphone",
      "-readOnScroll", "YES",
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
    tap("Observatory")
    let earth = row("thin blue atmosphere")
    let winter = row("winter sky")
    XCTAssertTrue(earth.waitForExistence(timeout: 6))
    earth.swipeUp()
    tap("Undo")
    tap("Filter & Sort")
    app.switches["Unread only"].firstMatch.coordinate(
      withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)
    ).tap()
    tap("Done")
    XCTAssertFalse(row("northern lights").waitForExistence(timeout: 1))
    tap("List options")
    tap("Select articles")
    earth.tap()
    winter.tap()
    capture("Selection")
    tap("Read status")
    tap("Mark read")
    XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
    capture("ReadConfirmation")
    let message = app.alerts.firstMatch.staticTexts.matching(
      NSPredicate(format: "label CONTAINS '2 articles' OR label CONTAINS '2 unread rows'"))
    XCTAssertTrue(message.firstMatch.exists, app.alerts.firstMatch.debugDescription)
    tap("Mark read")
    capture("Undo")
    tap("Undo")
    XCTAssertTrue(earth.waitForExistence(timeout: 5))
    winter.press(forDuration: 0.8)
    capture("Context")
    tap("Mark as read")
    tap("Mark above as read")
    tap("Mark read")
    tap("Undo")
    tap("List options")
    tap("Mark all as read")
    capture("Bulk")
    tap("Mark read")
    tap("Undo")
    XCTAssertTrue(earth.waitForExistence(timeout: 6))
    tap("List options")
    tap("Search here")
    let field = app.textFields["Search articles"]
    field.tap()
    field.typeText("winter")
    XCTAssertTrue(earth.waitForNonExistence(timeout: 4))
    XCTAssertTrue(winter.waitForExistence(timeout: 6))
    tap("Close search")
    XCTAssertTrue(earth.waitForExistence(timeout: 6))
    earth.tap()
    let reader = app.webViews.firstMatch
    XCTAssertTrue(reader.waitForExistence(timeout: 6))
    reader.swipeLeft()
    XCTAssertTrue(
      reader.staticTexts["A field guide to the winter sky"].waitForExistence(timeout: 5))
    reader.swipeRight()
    XCTAssertTrue(reader.staticTexts["Earth’s thin blue atmosphere"].waitForExistence(timeout: 5))
    reader.swipeUp()
    capture("Reader")
    app.terminate()
    app.launch()
    XCTAssertTrue(reader.staticTexts["Earth’s thin blue atmosphere"].waitForExistence(timeout: 8))
    let heading = reader.staticTexts["Earth’s thin blue atmosphere"]
    XCTAssertTrue(heading.wait(for: \.isHittable, toEqual: false, timeout: 4))
    capture("Restored")

    if !pad { app.navigationBars.buttons.firstMatch.tap() }
    winter.press(forDuration: 0.8)
    tap("Delete article")
    tap("Cancel")
    XCTAssertTrue(winter.exists)
  }
}
