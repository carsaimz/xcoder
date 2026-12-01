package com.xcoder.server;

import java.io.IOException;
import java.util.HashMap;
import org.apache.cordova.*;
import org.json.JSONArray;
import org.json.JSONException;

public class Server extends CordovaPlugin {

  public HashMap<Integer, NanoHTTPDWebserver> servers;

  @Override
  public void initialize(CordovaInterface cordova, CordovaWebView webView) {
    super.initialize(cordova, webView);
    servers = new HashMap<Integer, NanoHTTPDWebserver>();
  }

  @Override
  public boolean execute(
    String action,
    JSONArray args,
    CallbackContext callbackContext
  )
    throws JSONException {
    if ("start".equals(action)) {
      try {
        this.start(args, callbackContext);
      } catch (IOException e) {
        e.printStackTrace();
      }
      return true;
    }
    if ("setOnRequestHandler".equals(action)) {
      this.setOnRequestHandler(args, callbackContext);
      return true;
    }
    if ("getIps".equals(action)) {
      this.getIps(callbackContext);
      return true;
    }
    if ("stop".equals(action)) {
      this.stop(args, callbackContext);
      return true;
    }
    if ("send".equals(action)) {
      this.send(args, callbackContext);
      return true;
    }
    return false; // Returning false results in a "MethodNotFound" error.
  }

  /**
   * Reports the device's site-local IPv4 addresses (10.x, 172.16-31.x,
   * 192.168.x) so the LAN server page can show reachable URLs for other
   * devices on the same Wi-Fi/hotspot. Empty array when offline.
   *
   * @param callbackContext
   */
  private void getIps(CallbackContext callbackContext) {
    JSONArray ips = new JSONArray();
    try {
      java.util.Enumeration<java.net.NetworkInterface> interfaces =
        java.net.NetworkInterface.getNetworkInterfaces();
      while (interfaces != null && interfaces.hasMoreElements()) {
        java.net.NetworkInterface networkInterface = interfaces.nextElement();
        try {
          if (
            !networkInterface.isUp() ||
            networkInterface.isLoopback() ||
            networkInterface.isPointToPoint()
          ) {
            continue;
          }
        } catch (Exception e) {
          continue;
        }
        java.util.Enumeration<java.net.InetAddress> addresses =
          networkInterface.getInetAddresses();
        while (addresses.hasMoreElements()) {
          java.net.InetAddress address = addresses.nextElement();
          if (address.isSiteLocalAddress()) {
            String host = address.getHostAddress();
            if (!ips.toString().contains(host)) {
              ips.put(host);
            }
          }
        }
      }
    } catch (Exception e) {
      e.printStackTrace();
    }
    callbackContext.success(ips);
  }

  /**
   * Starts the server
   *
   * @param args
   * @param callbackContext
   */
  private void start(JSONArray args, CallbackContext callbackContext)
    throws JSONException, IOException {
    Integer port = 8080;

    if (args.length() == 1) {
      port = args.getInt(0);
    }

    NanoHTTPDWebserver server = servers.get(port);
    if (server != null) {
      callbackContext.success("Server started on port " + port);
      return;
    }

    try {
      server = new NanoHTTPDWebserver(port, cordova.getContext());
      server.start();
      servers.put(port, server);
      callbackContext.success("Server started on port " + port);
    } catch (Exception e) {
      callbackContext.sendPluginResult(
        new PluginResult(PluginResult.Status.ERROR, e.getMessage())
      );
    }
  }

  private void setOnRequestHandler(
    JSONArray args,
    CallbackContext callbackContext
  )
    throws JSONException {
    Integer port = args.getInt(0);
    NanoHTTPDWebserver server = servers.get(port);
    if (server == null) {
      callbackContext.error("Server not started on port " + port);
      return;
    }
    server.onRequestCallbackContext = callbackContext;
  }

  /**
   * Stops the server
   *
   * @param args
   * @param callbackContext
   */
  private void stop(JSONArray args, CallbackContext callbackContext)
    throws JSONException {
    Integer port = args.getInt(0);
    NanoHTTPDWebserver server = servers.get(port);
    if (server == null) {
      callbackContext.error("Server not started on port " + port);
      return;
    }
    server.stop();
    servers.remove(port);
    callbackContext.sendPluginResult(new PluginResult(PluginResult.Status.OK));
  }

  /**
   * Will be called if the js context sends an response to the webserver
   *
   * @param args            {UUID: {...}}
   * @param callbackContext
   * @throws JSONException
   */
  private void send(JSONArray args, CallbackContext callbackContext)
    throws JSONException {
    Integer port = args.getInt(0);
    NanoHTTPDWebserver server = this.servers.get(port);
    if (server == null) {
      callbackContext.sendPluginResult(
        new PluginResult(PluginResult.Status.ERROR, "Server not running")
      );
      return;
    }
    server.responses.put(args.getString(1), args.get(2));
    callbackContext.sendPluginResult(new PluginResult(PluginResult.Status.OK));
  }
}
