# space Specification

## Purpose
Lets the caller read the space that the API token is bound to and the structures it contains, which agents need before they can create or query objects.

## Requirements

### Requirement: Get the space
`capacities space get` SHALL return the space bound to the active token, with the same fields as the Capacities `GET /space` response: `id`, `title` and `icon` when set.
It SHALL be a `read`, idempotent command.

#### Scenario: Get space as JSON
- **WHEN** `capacities space get --json` runs with a valid token
- **THEN** the result contains the space `id` and `title` exactly as the API returned them

#### Scenario: Get space as text
- **WHEN** `capacities space get --pretty` runs
- **THEN** the output shows the space title and id in readable form

### Requirement: List the space structures
`capacities space structures` SHALL return the structures visible in the space, with the same shape as the Capacities `GET /space/structures` response, including property definitions and collections.
It SHALL be a `read`, idempotent command.

#### Scenario: Structures as JSON
- **WHEN** `capacities space structures --json` runs with a valid token
- **THEN** the result contains a `structures` array where each entry has `id`, `title`, `pluralName`, `propertyDefinitions`, `labelColor` and `collections`

#### Scenario: Structures as text
- **WHEN** `capacities space structures --pretty` runs
- **THEN** the output lists one structure per row with its id, title and number of properties

#### Scenario: Select structure fields
- **WHEN** `capacities space structures --json --fields structures.id,structures.title` runs
- **THEN** each entry in `structures` contains only `id` and `title`
