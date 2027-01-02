import XCTest

final class BrowsingTests: XCTestCase {
  @MainActor
  func testBrowseFeed() {
    continueAfterFailure = false
    let app = XCUIApplication()
    let liveTest = ProcessInfo.processInfo.environment["RSS_TEST_DATABASE"] == "1"
    let port = liveTest ? 18762 : 18761
    app.launchArguments = ["-server", "http://127.0.0.1:\(port)", "-username", "reader"]
    app.launch()
    let password = app.secureTextFields.firstMatch
    let pad = UIDevice.current.userInterfaceIdiom == .pad
    if pad { XCUIDevice.shared.orientation = .landscapeLeft }
    func shot(_ name: String) {
      Thread.sleep(forTimeInterval: 1.65)
      let capture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
      capture.name = name
      capture.lifetime = .keepAlways
      add(capture)
    }
    func tap(_ name: String) {
      let button = app.buttons[name].firstMatch
      if ["Manage feeds", "Smart Folders", "Sync & Offline", "Sign out"].contains(name),
        !button.isHittable, app.buttons["Reader appearance"].isHittable
      {
        app.buttons["Reader appearance"].swipeUp()
      }
      XCTAssertTrue(button.wait(for: \.isHittable, toEqual: true, timeout: 5), name)
      button.tap()
    }
    func back() {
      app.navigationBars.buttons.element(boundBy: 0).tap()
    }
    func revealLibrary() {
      if pad && app.buttons["Show Sidebar"].firstMatch.isHittable {
        tap("Show Sidebar")
      }
    }
    func choose(_ title: String) {
      let row = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
      XCTAssertTrue(row.wait(for: \.isHittable, toEqual: true, timeout: 6), title)
      row.tap()
    }
    if password.waitForExistence(timeout: 2) {
      password.tap()
      password.typeText("fixture\n")
      let dismiss = app.buttons["Not Now"].firstMatch
      if dismiss.waitForExistence(timeout: 8) {
        dismiss.tap()
        if !dismiss.waitForNonExistence(timeout: 2) { dismiss.tap() }
        XCTAssertTrue(dismiss.waitForNonExistence(timeout: 5))
      }
    }
    if !pad {
      for _ in 0..<2
      where !app.buttons["Settings"].exists && app.navigationBars.buttons.firstMatch.exists {
        back()
      }
    }
    if liveTest { shot("01-Library") }
    XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 6))
    if liveTest && ProcessInfo.processInfo.environment["RSS_LIST_TEST"] == "1" {
      tap("Settings")
      shot("12-Settings")
      tap("Article List")
      shot("13-Density")
      tap("Compact")
      back()
      tap("Done")
      tap("All Feeds")
      shot("14-Compact")
      if !pad { back() }
      tap("Settings")
      tap("Article List")
      tap("Comfortable")
      back()
      tap("Done")
      tap("Science")
      shot("15-Science")
      if !pad { back() }
      tap("Observatory")
      shot("16-Feed")
      let row = app.buttons.matching(NSPredicate(format: "label CONTAINS 'winter sky'")).firstMatch
      XCTAssertTrue(row.waitForExistence(timeout: 5))
      row.swipeLeft(velocity: .slow)
      shot("17-Swipe")
      if !pad { back() }
      tap("Search articles")
      let field = app.textFields["Search articles"]
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      field.tap()
      field.typeText("sky")
      XCTAssertTrue(
        app.buttons.matching(NSPredicate(format: "label CONTAINS 'winter sky'")).firstMatch
          .waitForExistence(timeout: 8))
      shot("18-Search")
      if !pad { back() } else { field.typeText("\n") }
      tap("Add Feed")
      shot("19-Add")
      tap("Cancel")
      tap("Settings")
      tap("Manage feeds")
      shot("20-Feeds")
      back()
      tap("Smart Folders")
      shot("21-Folders")
      back()
      tap("Sync & Offline")
      app.switches["Automatic downloads"].firstMatch.swipeUp()
      if !app.buttons["Saved snapshot"].isHittable { app.staticTexts["Storage"].firstMatch.swipeUp() }
      tap("Saved snapshot")
      tap("Download Saved")
      XCTAssertTrue(app.buttons["Remove download"].waitForExistence(timeout: 8))
      shot("22-Offline")
      tap("Remove download")
      back()
      tap("Done")
      return
    }
    if liveTest {
      tap("Unread")
      choose("Earth’s thin blue atmosphere")
      XCTAssertTrue(app.webViews.staticTexts["A view from orbit"].waitForExistence(timeout: 8))
      shot("02-Reader")
      if !pad {
        for action in ["Mark read", "Mark unread", "Save", "Unsave"] {
          tap(action)
        }
        XCTAssertTrue(app.buttons["Save"].waitForExistence(timeout: 5))
      }
      tap("Next article")
      XCTAssertTrue(
        app.webViews.staticTexts["A field guide to the winter sky"].waitForExistence(timeout: 8))
      shot("03-Next")
      tap("Previous article")
      if !pad { back() }
      XCTAssertFalse(
        app.buttons.matching(NSPredicate(format: "label CONTAINS 'Why the northern lights'"))
          .firstMatch.exists)
      shot("04-Unread")
      tap("Filter & Sort")
      shot("05-Filter")
      tap("Cancel")
      if !pad { back() }
      tap("Saved")
      XCTAssertFalse(
        app.buttons.matching(NSPredicate(format: "label CONTAINS 'thin blue atmosphere'"))
          .firstMatch.exists)
      shot("06-Saved")
      choose("Why the northern lights")
      XCTAssertTrue(app.webViews.staticTexts["Reading the colours"].waitForExistence(timeout: 8))
      shot("07-Aurora")
      tap("Appearance")
      shot("08-Appearance")
      tap("Dark")
      tap("Done")
      if pad {
        tap("Focus")
        tap("Show list")
      }
      shot("09-Night")
      tap("Appearance")
      tap("Sepia")
      tap("Done")
      if pad { tap("Focus") }
      shot("10-Focus")
      tap("Appearance")
      shot("11-Sepia")
      tap("System")
      tap("Done")
      if pad {
        tap("Show list")
      } else {
        back()
        back()
      }
      return
    }
    // Exercise a cold launch with a saved session, before opening any Article.
    app.terminate()
    app.launch()
    revealLibrary()
    XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 10))
    let order = NSPredicate(format: "label == 'All Feeds' AND value == %@",
      "Newest first · Individual articles")
    XCTAssertTrue(app.buttons.matching(order).firstMatch.waitForExistence(timeout: 6))
    tap("Unread")
    XCTAssertTrue(
      app.buttons.matching(NSPredicate(format: "label CONTAINS 'Moonrise'")).firstMatch
        .waitForExistence(timeout: 5))
    XCTAssertFalse(
      app.buttons.matching(NSPredicate(format: "label CONTAINS 'Moon atlas'")).firstMatch.exists)
    if !pad { back() }
    tap("Saved")
    XCTAssertTrue(
      app.buttons.matching(NSPredicate(format: "label CONTAINS 'Moon atlas'")).firstMatch
        .waitForExistence(timeout: 5))
    XCTAssertFalse(
      app.buttons.matching(NSPredicate(format: "label CONTAINS 'Moonrise'")).firstMatch.exists)
    if !pad { back() }
    tap("All Feeds")
    choose("Moon atlas")
    if !pad {
      back()
      back()
    }
    choose("Observatory")
    choose("Aurora")
    XCTAssertTrue(app.webViews.staticTexts["Northern lights."].waitForExistence(timeout: 10))
    for label in ["Mark read", "Save", "Mark unread", "Unsave"] {
      let button = app.buttons[label]
      XCTAssertTrue(button.wait(for: \.isEnabled, toEqual: true, timeout: 5))
      button.tap()
    }
    XCTAssertTrue(app.buttons["Save"].waitForExistence(timeout: 5))
    app.terminate()
    app.launch()
    XCTAssertTrue(app.webViews.staticTexts["Northern lights."].waitForExistence(timeout: 10))
    revealLibrary()
    if !pad {
      back()
      back()
    }
    tap("Settings")
    tap("Sign out")
    XCTAssertTrue(password.waitForExistence(timeout: 4))
    app.terminate()
    app.launch()
    XCTAssertTrue(password.waitForExistence(timeout: 4))
  }
}
