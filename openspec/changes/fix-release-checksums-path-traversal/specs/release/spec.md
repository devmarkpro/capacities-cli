# Spec Delta

## MODIFIED Requirements

### Requirement: Checksums and build provenance
Every published binary SHALL have a SHA-256 entry in `checksums.txt` and a GitHub build-provenance attestation.
Checksum generation SHALL fail on missing, empty, or unexpected binary files.
Checksum generation SHALL confine the release directory to the working directory after resolving symbolic links and SHALL fail with a nonzero exit code without reading or writing outside the workspace.
Publication SHALL wait for successful attestation and SHALL NOT overwrite an existing release.

#### Scenario: Complete checksum manifest
- **WHEN** checksums are generated for a complete binary set
- **THEN** `checksums.txt` contains five filename-sorted SHA-256 entries matching those bytes

#### Scenario: Incomplete or contaminated binary set
- **WHEN** a binary is missing or empty, or an unexpected file is in the binary directory
- **THEN** checksum generation fails with a nonzero exit code

#### Scenario: Release directory outside workspace
- **WHEN** checksum generation receives a relative traversal (`../outside`), partial-prefix sibling path, or absolute path outside the working directory
- **THEN** it fails with a nonzero exit code and an error diagnostic without reading or writing files outside the workspace

#### Scenario: Symlinked release directory escapes workspace
- **WHEN** checksum generation receives a path inside the working directory whose canonical target resolves through a symbolic link outside the working directory
- **THEN** it fails with a nonzero exit code and an error diagnostic without reading or writing files outside the workspace

#### Scenario: Attestation fails
- **WHEN** build-provenance attestation fails
- **THEN** the publication step does not run

#### Scenario: Previously published tag
- **WHEN** publication is retried for a tag with an existing release
- **THEN** it fails without replacing existing assets

#### Scenario: Existing draft or unavailable release lookup
- **WHEN** the tag already has a draft release or the release lookup fails
- **THEN** publication fails before creating or editing a release
