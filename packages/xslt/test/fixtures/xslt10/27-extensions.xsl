<?xml version="1.0"?>
<!-- Extension elements with xsl:fallback, and function-available and element-available to choose a way. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:ext="urn:no-such-extension" xmlns:exsl="http://exslt.org/common"
    extension-element-prefixes="ext" exclude-result-prefixes="exsl">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:template match="/">
    <out>
      <ext:shout>
        <xsl:fallback><fallback>used</fallback></xsl:fallback>
      </ext:shout>
      <functions
          node-set="{function-available('exsl:node-set')}"
          missing="{function-available('ext:missing')}"
          concat="{function-available('concat')}"
          version="{system-property('xsl:version') &gt;= 1}"/>
      <elements
          shout="{element-available('ext:shout')}"
          for-each="{element-available('xsl:for-each')}"/>
      <xsl:choose>
        <xsl:when test="function-available('ext:missing')"><xsl:value-of select="ext:missing()"/></xsl:when>
        <xsl:otherwise><chose>otherwise</chose></xsl:otherwise>
      </xsl:choose>
    </out>
  </xsl:template>
</xsl:stylesheet>
