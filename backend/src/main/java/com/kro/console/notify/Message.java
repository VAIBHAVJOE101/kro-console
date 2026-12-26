package com.kro.console.notify;

import java.util.Map;

/** One notification. path is the page of the console it is about, such as /access/requests. */
public record Message(String title, String text, Map<String, String> facts, String path) {}
