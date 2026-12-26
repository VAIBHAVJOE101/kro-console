package com.kro.console.api;

import com.kro.console.support.ApiException;
import com.kro.console.support.RequestId;
import io.fabric8.kubernetes.client.KubernetesClientException;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/** Errors as application/problem+json. The detail is written for the person, so unexpected ones stay generic. */
@RestControllerAdvice
class ApiErrors extends ResponseEntityExceptionHandler {
    @ExceptionHandler
    ProblemDetail known(ApiException e) {
        return ProblemDetail.forStatusAndDetail(e.status(), e.getMessage());
    }

    /** The cluster said no, or did not answer. Its own words are the most useful ones. */
    @ExceptionHandler
    ProblemDetail cluster(KubernetesClientException e) {
        String said = e.getStatus() != null && e.getStatus().getMessage() != null ? e.getStatus().getMessage() : "";
        if (e.getCode() == 401 || e.getCode() == 403) {
            return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_GATEWAY, "The cluster refused the account the console uses. " + said);
        }
        if (e.getCode() >= 400 && e.getCode() < 500) {
            return ProblemDetail.forStatusAndDetail(HttpStatus.valueOf(e.getCode()), said.isEmpty() ? "The cluster rejected this request." : said);
        }
        LoggerFactory.getLogger(ApiErrors.class).warn("Cluster request failed: {}", e.getMessage());
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_GATEWAY, "The backend cannot reach this cluster right now.");
    }

    @ExceptionHandler
    ProblemDetail unexpected(RuntimeException e) {
        LoggerFactory.getLogger(ApiErrors.class).error("Request failed", e);
        return ProblemDetail.forStatusAndDetail(HttpStatus.INTERNAL_SERVER_ERROR, "Something went wrong on the server. The backend log has the details under request " + RequestId.current() + ".");
    }
}
