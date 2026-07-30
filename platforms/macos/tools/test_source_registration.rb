#!/usr/bin/env ruby
# frozen_string_literal: true

require "fileutils"
require "xcodeproj"

macos_root = File.expand_path("..", __dir__)
project_path = File.join(macos_root, "Atlas.xcodeproj")
registration_script = File.join(__dir__, "add_launcher_files.rb")
fixture_directory = File.join(macos_root, "Atlas", "Settings", "RegistrationFixture")
fixture_path = File.join(fixture_directory, "NestedRegistrationFixture.swift")

def load_project(path)
  Xcodeproj::Project.open(path)
end

def target_named(project, name)
  project.targets.find { |target| target.name == name } or abort "#{name} target missing"
end

def nested_group(parent, *segments)
  segments.reduce(parent) { |group, segment| group[segment] }
end

project = load_project(project_path)
abort "macOS floor is not 14.0" unless project.build_configurations.all? { |configuration|
  configuration.build_settings["MACOSX_DEPLOYMENT_TARGET"] == "14.0"
}

FileUtils.mkdir_p(fixture_directory)
File.write(fixture_path, "import Foundation\n")

begin
  abort "source registration failed" unless system("ruby", registration_script)

  project = load_project(project_path)
  atlas_group = project.main_group["Atlas"] or abort "Atlas group missing"
  atlas_target = target_named(project, "Atlas")
  fixture_group = nested_group(atlas_group, "Settings", "RegistrationFixture")
  fixture_reference = fixture_group&.files&.find { |file| file.path == "NestedRegistrationFixture.swift" }
  abort "nested Settings source is not registered" unless fixture_reference
  abort "nested Settings source is not in Sources" unless
    atlas_target.source_build_phase.files_references.include?(fixture_reference)

  resources_group = atlas_group["Resources"] or abort "Resources group missing"
  catalog_reference = resources_group.files.find { |file| file.path == "Localizable.xcstrings" }
  abort "Localizable.xcstrings is not registered" unless catalog_reference
  abort "Localizable.xcstrings is not in Resources" unless
    atlas_target.resources_build_phase.files_references.include?(catalog_reference)
ensure
  FileUtils.rm_f(fixture_path)
  FileUtils.rm_rf(fixture_directory)
  system("ruby", registration_script)
end

puts "source registration verified"
