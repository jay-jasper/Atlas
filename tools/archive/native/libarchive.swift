// 系统自带的 libarchive。SDK 里有库，没有头文件，用到的函数在这里声明。
import Foundation

typealias Handle = OpaquePointer
@_silgen_name("archive_read_new") func archive_read_new() -> Handle?
@_silgen_name("archive_read_free") @discardableResult func archive_read_free(_: Handle?) -> Int32
@_silgen_name("archive_read_support_filter_all") @discardableResult func archive_read_support_filter_all(_: Handle?) -> Int32
@_silgen_name("archive_read_support_format_all") @discardableResult func archive_read_support_format_all(_: Handle?) -> Int32
@_silgen_name("archive_read_add_passphrase") @discardableResult func archive_read_add_passphrase(_: Handle?, _: UnsafePointer<CChar>) -> Int32
@_silgen_name("archive_read_open_filenames") func archive_read_open_filenames(_: Handle?, _: UnsafeMutablePointer<UnsafePointer<CChar>?>, _: Int) -> Int32
@_silgen_name("archive_read_next_header") func archive_read_next_header(_: Handle?, _: UnsafeMutablePointer<Handle?>) -> Int32
@_silgen_name("archive_read_data_block") func archive_read_data_block(_: Handle?, _: UnsafeMutablePointer<UnsafeRawPointer?>, _: UnsafeMutablePointer<Int>, _: UnsafeMutablePointer<Int64>) -> Int32
@_silgen_name("archive_filter_bytes") func archive_filter_bytes(_: Handle?, _: Int32) -> Int64
@_silgen_name("archive_error_string") func archive_error_string(_: Handle?) -> UnsafePointer<CChar>?
@_silgen_name("archive_write_disk_new") func archive_write_disk_new() -> Handle?
@_silgen_name("archive_write_disk_set_options") @discardableResult func archive_write_disk_set_options(_: Handle?, _: Int32) -> Int32
@_silgen_name("archive_write_data_block") func archive_write_data_block(_: Handle?, _: UnsafeRawPointer?, _: Int, _: Int64) -> Int
@_silgen_name("archive_write_new") func archive_write_new() -> Handle?
@_silgen_name("archive_write_free") @discardableResult func archive_write_free(_: Handle?) -> Int32
@_silgen_name("archive_write_close") func archive_write_close(_: Handle?) -> Int32
@_silgen_name("archive_write_set_format_by_name") func archive_write_set_format_by_name(_: Handle?, _: UnsafePointer<CChar>) -> Int32
@_silgen_name("archive_write_add_filter_gzip") @discardableResult func archive_write_add_filter_gzip(_: Handle?) -> Int32
@_silgen_name("archive_write_set_options") func archive_write_set_options(_: Handle?, _: UnsafePointer<CChar>) -> Int32
@_silgen_name("archive_write_set_passphrase") func archive_write_set_passphrase(_: Handle?, _: UnsafePointer<CChar>) -> Int32
@_silgen_name("archive_write_open_filename") func archive_write_open_filename(_: Handle?, _: UnsafePointer<CChar>) -> Int32
@_silgen_name("archive_write_header") func archive_write_header(_: Handle?, _: Handle?) -> Int32
@_silgen_name("archive_write_data") func archive_write_data(_: Handle?, _: UnsafeRawPointer, _: Int) -> Int
@_silgen_name("archive_write_finish_entry") func archive_write_finish_entry(_: Handle?) -> Int32
@_silgen_name("archive_entry_new") func archive_entry_new() -> Handle?
@_silgen_name("archive_entry_free") func archive_entry_free(_: Handle?)
@_silgen_name("archive_entry_pathname") func archive_entry_pathname(_: Handle?) -> UnsafePointer<CChar>?
@_silgen_name("archive_entry_pathname_utf8") func archive_entry_pathname_utf8(_: Handle?) -> UnsafePointer<CChar>?
@_silgen_name("archive_entry_set_pathname") func archive_entry_set_pathname(_: Handle?, _: UnsafePointer<CChar>)
@_silgen_name("archive_entry_hardlink") func archive_entry_hardlink(_: Handle?) -> UnsafePointer<CChar>?
@_silgen_name("archive_entry_set_symlink") func archive_entry_set_symlink(_: Handle?, _: UnsafePointer<CChar>)
@_silgen_name("archive_entry_size") func archive_entry_size(_: Handle?) -> Int64
@_silgen_name("archive_entry_set_size") func archive_entry_set_size(_: Handle?, _: Int64)
@_silgen_name("archive_entry_filetype") func archive_entry_filetype(_: Handle?) -> mode_t
@_silgen_name("archive_entry_set_filetype") func archive_entry_set_filetype(_: Handle?, _: UInt32)
@_silgen_name("archive_entry_set_perm") func archive_entry_set_perm(_: Handle?, _: mode_t)
@_silgen_name("archive_entry_mtime") func archive_entry_mtime(_: Handle?) -> Int
@_silgen_name("archive_entry_set_mtime") func archive_entry_set_mtime(_: Handle?, _: Int, _: Int)
@_silgen_name("archive_entry_is_encrypted") func archive_entry_is_encrypted(_: Handle?) -> Int32

let (OK, EOFF, WARN): (Int32, Int32, Int32) = (0, 1, -20)
func why(_ handle: Handle?) -> String { archive_error_string(handle).map { String(cString: $0) } ?? "" }
