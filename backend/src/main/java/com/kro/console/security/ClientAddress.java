package com.kro.console.security;

import com.kro.console.settings.SettingsStore;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Behind a content delivery network every request seems to come from the network itself. The Settings page can name the header
 * with the visitor's own address, so the audit log is right and one visitor's failed sign-ins do not lock out others.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 20) // after X-Forwarded-For was read, before anybody asks for the address
class ClientAddress extends OncePerRequestFilter {
    private final SettingsStore settings;

    ClientAddress(SettingsStore settings) {
        this.settings = settings;
    }

    /** Health checks must not depend on the database. */
    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI();
        return !path.startsWith("/api/") && !path.startsWith("/login/") && !path.startsWith("/oauth2/");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
        String header = settings.sessions().addressHeader();
        String address = header.isEmpty() ? null : request.getHeader(header);
        if (address == null || !address.trim().matches("[0-9a-fA-F:.]{3,45}")) {
            chain.doFilter(request, response);
            return;
        }
        String visitor = address.trim();
        chain.doFilter(new HttpServletRequestWrapper(request) {
            @Override
            public String getRemoteAddr() {
                return visitor;
            }
        }, response);
    }
}
