package com.kro.console.access;

/**
 * The person behind a request. When an admin views the console as someone else, person is who they look through and
 * real is who they are. Permissions follow person, and the audit log names both.
 */
public record Actor(Person person, Person real, String ip, String client) {
    public boolean viewingAs() {
        return !person.id().equals(real.id());
    }
}
