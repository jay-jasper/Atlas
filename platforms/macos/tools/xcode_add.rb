#!/usr/bin/env ruby
# Adds source/test files to the Atlas Xcode project, idempotently.
#
# Usage:
#   ruby tools/xcode_add.rb app  Atlas/CommandPalette CalculatorProvider.swift ...
#   ruby tools/xcode_add.rb test AtlasTests           CalculatorProviderTests.swift ...
#   ruby tools/xcode_add.rb resource Atlas/Resources  Localizable.xcstrings ...
#
# First arg: target kind ("app" or "resource" -> Atlas, "test" -> AtlasTests)
# Second arg: group path relative to project root group (slash-separated)
# Remaining args: file basenames (already written to disk under the group's folder)

require "xcodeproj"

PROJECT = File.expand_path(File.join(__dir__, "..", "Atlas.xcodeproj"))

target_kind = ARGV.shift
group_path = ARGV.shift
files = ARGV

valid_target_kinds = %w[app test resource]
abort "usage: xcode_add.rb <app|test|resource> <group/path> file1 file2 ..." unless
  valid_target_kinds.include?(target_kind) && group_path && !files.empty?

proj = Xcodeproj::Project.open(PROJECT)
target_name = target_kind == "test" ? "AtlasTests" : "Atlas"
target = proj.targets.find { |t| t.name == target_name } or abort "no target #{target_name}"

# Resolve (creating if needed) the nested group.
group = proj.main_group
group_path.split("/").each do |seg|
  nxt = group[seg]
  group = nxt || group.new_group(seg, seg)
end

added = []
files.each do |basename|
  existing = group.files.find { |f| f.display_name == basename }
  if existing
    build_phase = target_kind == "resource" ? target.resources_build_phase : target.source_build_phase
    unless build_phase.files_references.include?(existing)
      if target_kind == "resource"
        build_phase.add_file_reference(existing)
      else
        target.add_file_references([existing])
      end
    end
    next
  end
  ref = group.new_reference(basename)
  if target_kind == "resource"
    target.resources_build_phase.add_file_reference(ref)
  else
    target.add_file_references([ref])
  end
  added << basename
end

proj.save
puts "#{target_name}: added #{added.size} file(s): #{added.join(', ')}" unless added.empty?
puts "#{target_name}: no new files (already present)" if added.empty?
