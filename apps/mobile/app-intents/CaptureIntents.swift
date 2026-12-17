import AppIntents
internal import ExpoAppIntents

// Capture actions for Shortcuts automations. Both run in the background
// (openAppWhenRun = false) and only queue the raw fields: the invocation is
// persisted by expo-app-intents (UserDefaults, max 100 pending) and JavaScript
// moves it into the capture inbox the next time the app opens.
//
// Setup on the iPhone (see the Setup screen in the app):
//   Shortcuts → Automation → New → Notification (iOS 27+) → pick the bank app
//     → action "Log bank notification", map App / Title / Subtitle / Body.
//   Shortcuts → Automation → New → Wallet (Transaction) → pick cards
//     → action "Log Apple Pay payment", map Merchant / Amount / Card.
//   Turn on "Run Immediately" for both.

struct LogBankNotificationIntent: AppIntent {
  static let title: LocalizedStringResource = "Log bank notification"
  static let description = IntentDescription("Queues a bank notification so Muntje can turn it into a transaction.")
  static let openAppWhenRun: Bool = false

  @Parameter(title: "App")
  var app: String?

  @Parameter(title: "Title")
  var notificationTitle: String?

  @Parameter(title: "Subtitle")
  var notificationSubtitle: String?

  @Parameter(title: "Body")
  var body: String

  @MainActor
  func perform() async throws -> some IntentResult {
    _ = await AppIntentDispatcher.shared.dispatch(
      name: "bankNotification",
      params: [
        "app": app.map { .string($0) } ?? .null,
        "title": notificationTitle.map { .string($0) } ?? .null,
        "subtitle": notificationSubtitle.map { .string($0) } ?? .null,
        "body": .string(body),
      ]
    )
    return .result()
  }
}

struct LogApplePayIntent: AppIntent {
  static let title: LocalizedStringResource = "Log Apple Pay payment"
  static let description = IntentDescription("Queues an Apple Pay transaction from a Wallet automation.")
  static let openAppWhenRun: Bool = false

  @Parameter(title: "Merchant")
  var merchant: String

  /// Text on purpose: Shortcuts turns the Wallet amount into text like "€23.40",
  /// and the shared parser handles every locale format.
  @Parameter(title: "Amount")
  var amount: String

  @Parameter(title: "Card")
  var card: String?

  @MainActor
  func perform() async throws -> some IntentResult {
    _ = await AppIntentDispatcher.shared.dispatch(
      name: "applePayTransaction",
      params: [
        "merchant": .string(merchant),
        "amount": .string(amount),
        "card": card.map { .string($0) } ?? .null,
      ]
    )
    return .result()
  }
}
