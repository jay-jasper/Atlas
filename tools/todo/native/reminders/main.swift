// 见 Reminders.swift。
if CommandLine.arguments.contains("check") { tell(rehearseReminders()) } else { keepReminders() }
