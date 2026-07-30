#!/usr/bin/env ruby
# Registers Launcher module sources + tests in Atlas.xcodeproj. Idempotent.
require "xcodeproj"

project_path = File.expand_path(File.join(__dir__, "..", "Atlas.xcodeproj"))
repo_macos = File.expand_path(File.join(__dir__, ".."))
project = Xcodeproj::Project.open(project_path)

app = project.targets.find { |t| t.name == "Atlas" } or abort "Atlas target missing"
tests = project.targets.find { |t| t.name == "AtlasTests" } or abort "AtlasTests target missing"

REMOVED_FILES = [
  "CommandPaletteView.swift",
  "CommandPaletteController.swift",
].freeze

def ensure_group(parent, name, path)
  parent[name] || parent.new_group(name, path)
end

def add_file(group, target, filename)
  reference = group.files.find { |f| f.path == filename } || group.new_reference(filename)
  unless target.source_build_phase.files_references.include?(reference)
    target.add_file_references([reference])
  end
end

def add_resource(group, target, filename)
  reference = group.files.find { |file| file.path == filename } || group.new_reference(filename)
  unless target.resources_build_phase.files_references.include?(reference)
    target.resources_build_phase.add_file_reference(reference)
  end
end

def prune_missing_files(group, disk_directory, extension)
  group.files.select { |file|
    file.path.to_s.end_with?(extension) &&
      !File.exist?(File.join(disk_directory, file.path.to_s))
  }.each do |reference|
    reference.build_files.each(&:remove_from_project)
    reference.remove_from_project
  end
end

def remove_group_tree(group)
  group.groups.each { |child| remove_group_tree(child) }
  group.files.each do |reference|
    reference.build_files.each(&:remove_from_project)
    reference.remove_from_project
  end
  group.remove_from_project
end

def sync_source_tree(group, target, disk_directory)
  return unless Dir.exist?(disk_directory)

  Dir.children(disk_directory).sort.each do |entry|
    path = File.join(disk_directory, entry)
    if File.directory?(path)
      ensure_group(group, entry, entry)
    elsif File.extname(entry) == ".swift"
      add_file(group, target, entry)
    end
  end
  group.groups.each do |child|
    child_directory = File.join(disk_directory, child.path.to_s)
    if Dir.exist?(child_directory)
      sync_source_tree(child, target, child_directory)
    else
      remove_group_tree(child)
    end
  end
  prune_missing_files(group, disk_directory, ".swift")
end

def sync_resource_tree(group, target, disk_directory)
  return unless Dir.exist?(disk_directory)

  Dir.children(disk_directory).sort.each do |entry|
    path = File.join(disk_directory, entry)
    if File.directory?(path)
      ensure_group(group, entry, entry)
    else
      add_resource(group, target, entry)
    end
  end
  group.groups.each do |child|
    child_directory = File.join(disk_directory, child.path.to_s)
    if Dir.exist?(child_directory)
      sync_resource_tree(child, target, child_directory)
    else
      remove_group_tree(child)
    end
  end
  group.files.select { |file| !File.exist?(File.join(disk_directory, file.path.to_s)) }.each do |reference|
    reference.build_files.each(&:remove_from_project)
    reference.remove_from_project
  end
end

atlas_group = project.main_group["Atlas"] or abort "Atlas group missing"

# Loose sources at Atlas/ root: register any that exist on disk but are missing
# from the target, and drop references whose file was deleted.
Dir.glob(File.join(repo_macos, "Atlas", "*.swift")).sort.each do |file|
  add_file(atlas_group, app, File.basename(file))
end
atlas_group.files.select { |f|
  f.path.to_s.end_with?(".swift") &&
    !File.exist?(File.join(repo_macos, "Atlas", f.path.to_s))
}.each do |reference|
  reference.build_files.each(&:remove_from_project)
  reference.remove_from_project
end

%w[Launcher MainShell AIChat MenuPanel].each do |dir|
  group = ensure_group(atlas_group, dir, dir)
  Dir.glob(File.join(repo_macos, "Atlas", dir, "*.swift")).sort.each do |file|
    add_file(group, app, File.basename(file))
  end
  # Prune references whose backing files were deleted.
  group.files.select { |f| !File.exist?(File.join(repo_macos, "Atlas", dir, f.path.to_s)) }.each do |reference|
    reference.build_files.each(&:remove_from_project)
    reference.remove_from_project
  end
end

%w[Tools Settings].each do |directory|
  group = ensure_group(atlas_group, directory, directory)
  sync_source_tree(group, app, File.join(repo_macos, "Atlas", directory))
end

resources_group = ensure_group(atlas_group, "Resources", "Resources")
sync_resource_tree(resources_group, app, File.join(repo_macos, "Atlas", "Resources"))

whisper_phase = app.shell_script_build_phases.find { |phase|
  phase.name == "Build Whisper CLI"
} || app.new_shell_script_build_phase("Build Whisper CLI")
whisper_phase.shell_path = "/bin/bash"
whisper_phase.shell_script = <<~'SCRIPT'
  if [[ "$CONFIGURATION" == "Direct Release" ]]; then
    "$SRCROOT/../../scripts/build_whisper_cli.sh"
  fi
SCRIPT
whisper_phase.input_paths = [
  "$(SRCROOT)/../../scripts/build_whisper_cli.sh",
  "$(SRCROOT)/../../.git/modules/vendor/whisper.cpp/HEAD",
]
whisper_phase.output_paths = [
  "$(SRCROOT)/Atlas/Resources/bin/whisper-cli",
  "$(SRCROOT)/../../build/whisper-cli.commit",
]
resources_index = app.build_phases.index(app.resources_build_phase)
if resources_index && app.build_phases.index(whisper_phase) > resources_index
  app.build_phases.move(whisper_phase, resources_index)
end

# Provider icon SVGs → app resources build phase.
aichat_group = atlas_group["AIChat"]
icons_group = ensure_group(aichat_group, "ProviderIcons", "ProviderIcons")
Dir.glob(File.join(repo_macos, "Atlas", "AIChat", "ProviderIcons", "*.svg")).sort.each do |file|
  name = File.basename(file)
  reference = icons_group.files.find { |f| f.path == name } || icons_group.new_reference(name)
  unless app.resources_build_phase.files_references.include?(reference)
    app.resources_build_phase.add_file_reference(reference)
  end
end

palette_parent = atlas_group["CommandPalette"]
if palette_parent
  ["SystemSettingsProvider.swift", "SystemSettingsIcons.swift"].each do |name|
    next unless File.exist?(File.join(repo_macos, "Atlas", "CommandPalette", name))
    add_file(palette_parent, app, name)
  end
end

launcher_parent = atlas_group["Launcher"]
search_group = ensure_group(launcher_parent, "Search", "Search")
Dir.glob(File.join(repo_macos, "Atlas", "Launcher", "Search", "*.swift")).sort.each do |file|
  add_file(search_group, app, File.basename(file))
end

widgets_parent = atlas_group["MenuPanel"]
widgets_group = ensure_group(widgets_parent, "Widgets", "Widgets")
Dir.glob(File.join(repo_macos, "Atlas", "MenuPanel", "Widgets", "*.swift")).sort.each do |file|
  add_file(widgets_group, app, File.basename(file))
end

tests_group = project.main_group["AtlasTests"] or abort "AtlasTests group missing"
# Every test file, so a new suite is never silently left out of the target.
Dir.glob(File.join(repo_macos, "AtlasTests", "*.swift")).sort.each do |file|
  add_file(tests_group, tests, File.basename(file))
end

# Prune test references whose backing files were deleted.
tests_group.files.select { |f| !File.exist?(File.join(repo_macos, "AtlasTests", f.path.to_s)) }.each do |reference|
  reference.build_files.each(&:remove_from_project)
  reference.remove_from_project
end

# Drop references to palette view layer files once they are deleted from disk;
# re-add them while they still exist.
palette_group = atlas_group["CommandPalette"]
if palette_group
  REMOVED_FILES.each do |name|
    next unless File.exist?(File.join(repo_macos, "Atlas", "CommandPalette", name))
    add_file(palette_group, app, name)
  end
  stale = palette_group.files.select do |f|
    REMOVED_FILES.include?(f.path) &&
      !File.exist?(File.join(repo_macos, "Atlas", "CommandPalette", f.path))
  end
  stale.each do |reference|
    reference.build_files.each(&:remove_from_project)
    reference.remove_from_project
  end
end

project.save
puts "Launcher files registered"
