// 到期的提醒事项。和待办用同一份，见 todo/native/reminders/Reminders.swift。
if CommandLine.arguments.contains("check") { tell(rehearseReminders()) } else { keepReminders() }
